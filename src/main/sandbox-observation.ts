import { execFile } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';

import {
  SANDBOX_APP_OWNER,
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_DRM_RENDER_NODE,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
  SANDBOX_OWNER_ENV,
  emptySandboxInventory,
  managedSandboxName,
  observeSandbox,
  parsePodmanContainerNames,
  parsePodmanInspect,
  resolveSandboxEnvironment,
  sandboxRuntimeDir,
  sandboxRuntimeRoot,
  sandboxRuntimeSpaceReason,
  sortObservedSandboxes,
} from '../shared/sandbox';
import type { DraftSandboxStatus } from '../shared/draft-sandbox';
import type {
  SandboxEnvironment,
  SandboxInventory,
  SandboxObservation,
  SandboxOperation,
  SessionSandboxAttachment,
  SandboxSnapshot,
} from '../shared/sandbox';

const PODMAN_TIMEOUT_MS = 8000;
const DEFAULT_POLL_INTERVAL_MS = 3000;

export interface PodmanCommandResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly missing: boolean;
}

export type PodmanRunner = (
  args: readonly string[],
  environment: SandboxEnvironment,
) => Promise<PodmanCommandResult>;

export interface SandboxObserverOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly home?: string;
  readonly runPodman?: PodmanRunner;
  readonly readTextFile?: (path: string) => Promise<string | null>;
  readonly renderNodePresent?: () => boolean;
  readonly now?: () => string;
  readonly pollIntervalMs?: number;
  readonly attachments?: () => readonly SessionSandboxAttachment[];
  readonly operations?: (inventory: SandboxInventory) => readonly SandboxOperation[];
  readonly draftSandboxes?: () => readonly DraftSandboxStatus[];
  readonly harnessAvailable?: () => boolean;
  readonly runtimeFreeBytes?: (environment: SandboxEnvironment) => number | null;
}

export interface SandboxObserver {
  getSnapshot(): SandboxSnapshot;
  refresh(): Promise<SandboxSnapshot>;
  notify(): void;
  onChange(listener: (snapshot: SandboxSnapshot) => void): () => void;
  start(): void;
  dispose(): void;
}

export function sandboxChildEnv(environment: SandboxEnvironment): NodeJS.ProcessEnv {
  return {
    ...process.env,
    XDG_RUNTIME_DIR: environment.XDG_RUNTIME_DIR,
    HOME: environment.HOME,
    [SANDBOX_OWNER_ENV]: SANDBOX_APP_OWNER,
  };
}

export function runPodman(
  args: readonly string[],
  environment: SandboxEnvironment,
): Promise<PodmanCommandResult> {
  return new Promise((resolve) => {
    execFile(
      'podman',
      [...args],
      { env: sandboxChildEnv(environment), timeout: PODMAN_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ ok: true, stdout, stderr, missing: false });
          return;
        }
        const code = (error as NodeJS.ErrnoException).code;
        resolve({
          ok: false,
          stdout,
          stderr,
          missing: code === 'ENOENT',
        });
      },
    );
  });
}

async function defaultReadTextFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

function defaultRuntimeFreeBytes(environment: SandboxEnvironment): number | null {
  let probe = sandboxRuntimeRoot(environment);
  while (!existsSync(probe)) {
    const parent = probe.replace(/\/[^/]*$/u, '');
    if (parent === probe || parent.length === 0) {
      return null;
    }
    probe = parent;
  }
  try {
    const stats = statfsSync(probe);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return '';
}

function failureReason(stderr: string): string {
  const line = firstLine(stderr);
  return line.length > 0 ? line : 'Podman inventory query failed.';
}

export async function readSandboxInventory(
  runner: PodmanRunner,
  readTextFile: (path: string) => Promise<string | null>,
  environment: SandboxEnvironment,
): Promise<SandboxInventory> {
  const list = await runner(
    [
      'ps',
      '-a',
      '--filter',
      `label=${SANDBOX_MANAGED_BY_LABEL}=${SANDBOX_MANAGED_BY_VALUE}`,
      '--format',
      '{{.Names}}',
    ],
    environment,
  );
  if (list.missing) {
    return emptySandboxInventory('Podman is not installed.');
  }
  if (!list.ok) {
    return emptySandboxInventory(failureReason(list.stderr));
  }
  const names = parsePodmanContainerNames(list.stdout);
  if (names.length === 0) {
    return { available: true, reason: null, sandboxes: [] };
  }
  const inspect = await runner(['inspect', ...names], environment);
  if (inspect.missing) {
    return emptySandboxInventory('Podman is not installed.');
  }
  if (!inspect.ok) {
    return emptySandboxInventory(failureReason(inspect.stderr));
  }
  let payload: unknown;
  try {
    payload = JSON.parse(inspect.stdout);
  } catch {
    return emptySandboxInventory('Podman inspection returned unreadable data.');
  }
  const containers = parsePodmanInspect(payload);
  if (containers === null) {
    return emptySandboxInventory('Podman inspection returned unreadable data.');
  }
  const sandboxes: SandboxObservation[] = [];
  for (const container of containers) {
    const name = managedSandboxName(container);
    if (name === null) {
      continue;
    }
    const runtimeDir = sandboxRuntimeDir(environment, name);
    const [nestedReady, state] = await Promise.all([
      readTextFile(`${runtimeDir}/nested-ready.json`),
      readTextFile(`${runtimeDir}/state.json`),
    ]);
    sandboxes.push(observeSandbox(container, name, { nestedReady, state }, environment));
  }
  return { available: true, reason: null, sandboxes: sortObservedSandboxes(sandboxes) };
}

function sameObservation(left: SandboxObservation, right: SandboxObservation): boolean {
  return (
    left.name === right.name &&
    left.state === right.state &&
    left.podmanState === right.podmanState &&
    left.containerId === right.containerId &&
    left.nestedReady === right.nestedReady &&
    left.repoMount === right.repoMount &&
    left.outbox === right.outbox &&
    left.size === right.size &&
    left.createdAt === right.createdAt &&
    left.runtimeStateDir === right.runtimeStateDir &&
    left.owner === right.owner
  );
}

function sameInventory(left: SandboxInventory, right: SandboxInventory): boolean {
  if (left.available !== right.available) {
    return false;
  }
  if (!left.available || !right.available) {
    if (left.available || right.available) {
      return false;
    }
    return left.reason === right.reason;
  }
  if (left.sandboxes.length !== right.sandboxes.length) {
    return false;
  }
  return left.sandboxes.every((sandbox, index) => {
    const other = right.sandboxes[index];
    return other !== undefined && sameObservation(sandbox, other);
  });
}

function sameAttachment(left: SessionSandboxAttachment, right: SessionSandboxAttachment): boolean {
  return (
    left.sandboxName === right.sandboxName &&
    left.sessionId === right.sessionId &&
    left.sessionTitle === right.sessionTitle &&
    left.sessionRunning === right.sessionRunning
  );
}

function sameOperation(left: SandboxOperation, right: SandboxOperation): boolean {
  return (
    left.sandboxName === right.sandboxName &&
    left.sessionId === right.sessionId &&
    left.phase === right.phase &&
    left.error === right.error
  );
}

function sameAttachments(
  left: readonly SessionSandboxAttachment[],
  right: readonly SessionSandboxAttachment[],
): boolean {
  return (
    left.length === right.length &&
    left.every((attachment, index) => {
      const other = right[index];
      return other !== undefined && sameAttachment(attachment, other);
    })
  );
}

function sameOperations(
  left: readonly SandboxOperation[],
  right: readonly SandboxOperation[],
): boolean {
  return (
    left.length === right.length &&
    left.every((operation, index) => {
      const other = right[index];
      return other !== undefined && sameOperation(operation, other);
    })
  );
}

function sameDraftStatus(left: DraftSandboxStatus, right: DraftSandboxStatus): boolean {
  return (
    left.draftId === right.draftId &&
    left.workingDirectory === right.workingDirectory &&
    left.sandboxName === right.sandboxName &&
    left.state === right.state &&
    left.building === right.building &&
    left.error === right.error
  );
}

function sameDraftSandboxes(
  left: readonly DraftSandboxStatus[],
  right: readonly DraftSandboxStatus[],
): boolean {
  return (
    left.length === right.length &&
    left.every((status, index) => {
      const other = right[index];
      return other !== undefined && sameDraftStatus(status, other);
    })
  );
}

function sameSnapshot(left: SandboxSnapshot, right: SandboxSnapshot): boolean {
  return (
    left.drmAvailable === right.drmAvailable &&
    left.drmReason === right.drmReason &&
    left.harnessAvailable === right.harnessAvailable &&
    sandboxRuntimeSpaceReason(left.runtimeFreeBytes) ===
      sandboxRuntimeSpaceReason(right.runtimeFreeBytes) &&
    sameInventory(left.inventory, right.inventory) &&
    sameAttachments(left.attachments, right.attachments) &&
    sameOperations(left.operations, right.operations) &&
    sameDraftSandboxes(left.draftSandboxes, right.draftSandboxes)
  );
}

export function createSandboxObserver(options: SandboxObserverOptions = {}): SandboxObserver {
  const home = options.home ?? homedir();
  const environment = resolveSandboxEnvironment(options.env ?? process.env, home);
  const runner = options.runPodman ?? runPodman;
  const readTextFile = options.readTextFile ?? defaultReadTextFile;
  const renderNodePresent =
    options.renderNodePresent ?? (() => existsSync(SANDBOX_DRM_RENDER_NODE));
  const now = options.now ?? (() => new Date().toISOString());
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const attachments = options.attachments ?? (() => []);
  const operations = options.operations ?? (() => []);
  const draftSandboxes = options.draftSandboxes ?? (() => []);
  const harnessAvailable = options.harnessAvailable ?? (() => true);
  const runtimeFreeBytes = options.runtimeFreeBytes ?? defaultRuntimeFreeBytes;
  const listeners = new Set<(snapshot: SandboxSnapshot) => void>();
  let current: SandboxSnapshot | null = null;
  let timer: NodeJS.Timeout | null = null;
  let inFlight: Promise<SandboxSnapshot> | null = null;

  function buildSnapshot(inventory: SandboxInventory): SandboxSnapshot {
    const drmAvailable = renderNodePresent();
    return {
      inventory,
      drmAvailable,
      drmReason: drmAvailable ? null : SANDBOX_DRM_MISSING_REASON,
      harnessAvailable: harnessAvailable(),
      runtimeFreeBytes: runtimeFreeBytes(environment),
      refreshedAt: now(),
      attachments: attachments(),
      operations: operations(inventory),
      draftSandboxes: draftSandboxes(),
    };
  }

  function assign(snapshot: SandboxSnapshot): SandboxSnapshot {
    const changed = current === null || !sameSnapshot(current, snapshot);
    current = snapshot;
    if (changed) {
      for (const listener of listeners) {
        listener(snapshot);
      }
    }
    return snapshot;
  }

  function refresh(): Promise<SandboxSnapshot> {
    if (inFlight !== null) {
      return inFlight;
    }
    inFlight = (async () => {
      let inventory: SandboxInventory;
      try {
        inventory = await readSandboxInventory(runner, readTextFile, environment);
      } catch {
        inventory = emptySandboxInventory('Podman inventory query failed.');
      }
      return assign(buildSnapshot(inventory));
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    getSnapshot(): SandboxSnapshot {
      return (
        current ?? buildSnapshot(emptySandboxInventory('Sandbox observation has not run yet.'))
      );
    },
    refresh,
    notify(): void {
      const inventory =
        current?.inventory ?? emptySandboxInventory('Sandbox observation has not run yet.');
      assign(buildSnapshot(inventory));
    },
    onChange(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(): void {
      if (timer !== null) {
        return;
      }
      void refresh();
      timer = setInterval(() => {
        void refresh();
      }, pollIntervalMs);
      timer.unref();
    },
    dispose(): void {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      listeners.clear();
    },
  };
}

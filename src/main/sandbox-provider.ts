import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { EMPTY_WORKER_SANDBOX_SNAPSHOT, parseWorkerSandboxSnapshot } from '../shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
import { isRecord } from '../shared/record';

const PROVIDER_KEY = Symbol.for('pocockpit.sandbox.snapshot-provider.v1');
const SNAPSHOT_DIR_NAME = 'pocockpit-sandbox-snapshots';
const MAX_PARENT_DEPTH = 4;

export type SandboxSnapshotProvider = () => WorkerSandboxSnapshot;
type SandboxSnapshotListener = (snapshot: WorkerSandboxSnapshot) => void;

interface SandboxSnapshotRegistry {
  provider: SandboxSnapshotProvider | null;
}

const listeners = new Set<SandboxSnapshotListener>();

function registry(): SandboxSnapshotRegistry {
  const holder = globalThis as unknown as Record<symbol, SandboxSnapshotRegistry | undefined>;
  const existing = holder[PROVIDER_KEY];
  if (existing !== undefined) {
    return existing;
  }
  const created: SandboxSnapshotRegistry = { provider: null };
  holder[PROVIDER_KEY] = created;
  return created;
}

export function setSandboxSnapshotProvider(provider: SandboxSnapshotProvider): void {
  registry().provider = provider;
}

export function clearSandboxSnapshotProvider(provider?: SandboxSnapshotProvider): void {
  const current = registry();
  if (provider === undefined || current.provider === provider) {
    current.provider = null;
  }
}

export function getRegisteredSandboxSnapshotProvider(): SandboxSnapshotProvider | null {
  return registry().provider;
}

export function readRegisteredSandboxSnapshot(): WorkerSandboxSnapshot {
  const provider = registry().provider;
  return provider === null ? EMPTY_WORKER_SANDBOX_SNAPSHOT : provider();
}

export function onSandboxSnapshot(listener: SandboxSnapshotListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifySandboxSnapshot(snapshot: WorkerSandboxSnapshot): void {
  for (const listener of [...listeners]) {
    try {
      listener(snapshot);
    } catch (error) {
      console.error('[pocockpit] sandbox snapshot listener failed:', error);
    }
  }
}

function snapshotDirectory(): string {
  const runtime = process.env['XDG_RUNTIME_DIR']?.trim() ?? '';
  if (runtime.length > 0) {
    return join(runtime, SNAPSHOT_DIR_NAME);
  }
  const configuredHome = process.env['HOME']?.trim() ?? '';
  return join(
    configuredHome.length > 0 ? configuredHome : homedir(),
    '.cache',
    'pocockpit',
    SNAPSHOT_DIR_NAME,
  );
}

function currentUidMatches(uid: number): boolean {
  return typeof process.getuid === 'function' ? uid === process.getuid() : true;
}

function verifiedSnapshotDirectory(): string | null {
  const directory = snapshotDirectory();
  try {
    if (!existsSync(directory)) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
    }
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      return null;
    }
    if (!currentUidMatches(stat.uid) || (stat.mode & 0o777) !== 0o700) {
      return null;
    }
    return directory;
  } catch {
    return null;
  }
}

export function sandboxSnapshotFilePath(parentSessionFile: string): string {
  const digest = createHash('sha256').update(parentSessionFile).digest('hex').slice(0, 32);
  return join(snapshotDirectory(), `${digest}.json`);
}

export function writeSandboxSnapshotFile(
  parentSessionFile: string,
  snapshot: WorkerSandboxSnapshot,
): void {
  const directory = verifiedSnapshotDirectory();
  if (directory === null) {
    return;
  }
  try {
    const target = sandboxSnapshotFilePath(parentSessionFile);
    const temp = `${target}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(temp, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
    renameSync(temp, target);
  } catch (error) {
    console.error('[pocockpit] failed to publish the Sandbox snapshot for subagents:', error);
  }
}

export function deleteSandboxSnapshotFile(parentSessionFile: string): void {
  try {
    rmSync(sandboxSnapshotFilePath(parentSessionFile), { force: true });
  } catch {
    return;
  }
}

function readSandboxSnapshotFile(parentSessionFile: string): WorkerSandboxSnapshot | null {
  if (verifiedSnapshotDirectory() === null) {
    return null;
  }
  const path = sandboxSnapshotFilePath(parentSessionFile);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || !currentUidMatches(stat.uid)) {
    return null;
  }
  if ((stat.mode & 0o777) !== 0o600) {
    return null;
  }
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  try {
    return parseWorkerSandboxSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readSessionHeaderParent(sessionFile: string): string | null {
  let raw: string;
  try {
    raw = readFileSync(sessionFile, 'utf8');
  } catch {
    return null;
  }
  const firstLine = raw.split('\n', 1)[0] ?? '';
  try {
    const header: unknown = JSON.parse(firstLine);
    if (!isRecord(header)) {
      return null;
    }
    const parent = header['parentSession'];
    return typeof parent === 'string' && parent.length > 0 ? parent : null;
  } catch {
    return null;
  }
}

export function resolveSandboxSnapshotForParent(
  parentSessionFile: string | undefined,
): WorkerSandboxSnapshot {
  let current = parentSessionFile ?? null;
  for (let depth = 0; depth <= MAX_PARENT_DEPTH && current !== null; depth += 1) {
    const found = readSandboxSnapshotFile(current);
    if (found !== null) {
      return found;
    }
    current = readSessionHeaderParent(current);
  }
  return EMPTY_WORKER_SANDBOX_SNAPSHOT;
}

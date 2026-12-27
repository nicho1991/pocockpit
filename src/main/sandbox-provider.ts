import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';

const PROVIDER_KEY = Symbol.for('pocockpit.sandbox.snapshot-provider.v1');

export type SandboxSnapshotProvider = () => WorkerSandboxSnapshot;

interface SandboxSnapshotRegistry {
  provider: SandboxSnapshotProvider | null;
}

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

export function hasSandboxSnapshotProvider(): boolean {
  return registry().provider !== null;
}

export function readRegisteredSandboxSnapshot(): WorkerSandboxSnapshot {
  const provider = registry().provider;
  return provider === null ? EMPTY_WORKER_SANDBOX_SNAPSHOT : provider();
}

import { SANDBOX_NAME_PATTERN } from './attachment-store';
import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_HARNESS_UNAVAILABLE_REASON,
  sandboxRuntimeSpaceReason,
} from './sandbox';

export const SANDBOX_START_DEFAULT_TIMEOUT_MS = 90_000;
export const SANDBOX_START_BUILD_TIMEOUT_MS = 15 * 60_000;
export const SANDBOX_BUILD_NOTICE = 'Building image';
export const SANDBOX_NAME_SUFFIX_LENGTH = 6;
export const SANDBOX_NAME_SUFFIX_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const SANDBOX_NAME_MAX_SLUG_LENGTH = 24;
export const SANDBOX_NAME_FALLBACK_SLUG = 'sandbox';

export function sandboxStartTimeoutMs(building: boolean): number {
  return building ? SANDBOX_START_BUILD_TIMEOUT_MS : SANDBOX_START_DEFAULT_TIMEOUT_MS;
}

export function isSandboxBuildNotice(chunk: string): boolean {
  return chunk.toLowerCase().includes(SANDBOX_BUILD_NOTICE.toLowerCase());
}

export function sandboxStartArgs(name: string, repoMount: string): readonly string[] {
  return ['start', '--name', name, '--repo', repoMount];
}

export function workingDirectoryName(workingDirectory: string): string {
  const parts = workingDirectory.split('/').filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? '';
}

export function sandboxWorkingDirectorySlug(workingDirectory: string): string {
  const slug = workingDirectoryName(workingDirectory)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+/u, '')
    .slice(0, SANDBOX_NAME_MAX_SLUG_LENGTH)
    .replace(/-+$/u, '');
  return SANDBOX_NAME_PATTERN.test(slug) ? slug : SANDBOX_NAME_FALLBACK_SLUG;
}

const SUFFIX_SPACE = SANDBOX_NAME_SUFFIX_ALPHABET.length ** SANDBOX_NAME_SUFFIX_LENGTH;

function suffixValue(random: () => number): number {
  const raw = Math.floor(random() * SUFFIX_SPACE);
  if (!Number.isFinite(raw)) {
    return 0;
  }
  return ((raw % SUFFIX_SPACE) + SUFFIX_SPACE) % SUFFIX_SPACE;
}

export function encodeSandboxSuffix(value: number): string {
  const base = SANDBOX_NAME_SUFFIX_ALPHABET.length;
  let remaining = ((value % SUFFIX_SPACE) + SUFFIX_SPACE) % SUFFIX_SPACE;
  let suffix = '';
  for (let index = 0; index < SANDBOX_NAME_SUFFIX_LENGTH; index += 1) {
    suffix = `${SANDBOX_NAME_SUFFIX_ALPHABET[remaining % base] ?? 'a'}${suffix}`;
    remaining = Math.floor(remaining / base);
  }
  return suffix;
}

export function generateSandboxName(
  workingDirectory: string,
  taken: readonly string[],
  random: () => number = Math.random,
): string {
  const slug = sandboxWorkingDirectorySlug(workingDirectory);
  const used = new Set(taken);
  const start = suffixValue(random);
  for (let offset = 0; offset < SUFFIX_SPACE; offset += 1) {
    const candidate = `${slug}-${encodeSandboxSuffix(start + offset)}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return `${slug}-${encodeSandboxSuffix(start)}`;
}

export interface SandboxPreflightRequest {
  readonly harnessAvailable: boolean;
  readonly podmanAvailable: boolean;
  readonly podmanReason: string | null;
  readonly drmAvailable: boolean;
  readonly drmReason: string | null;
  readonly runtimeFreeBytes?: number | null | undefined;
  readonly repoMount: string | null;
  readonly repoMountIsDirectory: boolean;
}

export type SandboxPreflightResult =
  { readonly ok: true; readonly reason: null } | { readonly ok: false; readonly reason: string };

const PREFLIGHT_OK: SandboxPreflightResult = { ok: true, reason: null };

export function checkSandboxPreflight(request: SandboxPreflightRequest): SandboxPreflightResult {
  if (!request.harnessAvailable) {
    return { ok: false, reason: SANDBOX_HARNESS_UNAVAILABLE_REASON };
  }
  if (!request.podmanAvailable) {
    return { ok: false, reason: request.podmanReason ?? 'Podman is not installed.' };
  }
  if (!request.drmAvailable) {
    return { ok: false, reason: request.drmReason ?? SANDBOX_DRM_MISSING_REASON };
  }
  const runtimeSpaceReason = sandboxRuntimeSpaceReason(request.runtimeFreeBytes);
  if (runtimeSpaceReason !== null) {
    return { ok: false, reason: runtimeSpaceReason };
  }
  const repoMount = request.repoMount?.trim() ?? '';
  if (repoMount.length === 0) {
    return { ok: false, reason: 'The Working Directory is missing.' };
  }
  if (!request.repoMountIsDirectory) {
    return { ok: false, reason: `Repo Mount ${repoMount} is not a directory.` };
  }
  return PREFLIGHT_OK;
}

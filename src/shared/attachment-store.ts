import { parseArtifact, upsertArtifact } from './artifact';
import type { Artifact } from './artifact';
import { isRecord } from './record';

export const SANDBOX_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/u;

export interface SessionAttachments {
  readonly artifacts: readonly Artifact[];
  readonly sandboxName?: string;
}

export interface AttachmentsState {
  readonly sessions: Readonly<Record<string, SessionAttachments>>;
}

export interface ArtifactSnapshot {
  readonly sessions: Readonly<Record<string, readonly Artifact[]>>;
}

export const EMPTY_ATTACHMENTS: AttachmentsState = { sessions: {} };

function parseSessionArtifacts(value: unknown): readonly Artifact[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const artifacts: Artifact[] = [];
  const refs = new Set<string>();
  for (const entry of value) {
    const artifact = parseArtifact(entry);
    if (artifact === null || refs.has(artifact.ref)) {
      continue;
    }
    refs.add(artifact.ref);
    artifacts.push(artifact);
  }
  return artifacts;
}

function parseSessionSandboxName(value: unknown): string | undefined {
  return typeof value === 'string' && SANDBOX_NAME_PATTERN.test(value) ? value : undefined;
}

function parseSessionAttachments(value: unknown): SessionAttachments | null {
  if (!isRecord(value)) {
    return null;
  }
  const artifacts = parseSessionArtifacts(value['artifacts']);
  const sandboxName = parseSessionSandboxName(value['sandboxName']);
  if (artifacts.length === 0 && sandboxName === undefined) {
    return null;
  }
  return { artifacts, ...(sandboxName !== undefined ? { sandboxName } : {}) };
}

export function parseAttachmentsState(value: unknown): AttachmentsState | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, SessionAttachments> = {};
  const sandboxOwners = new Set<string>();
  for (const [sessionId, raw] of Object.entries(rawSessions)) {
    if (sessionId.length === 0) {
      continue;
    }
    const parsed = parseSessionAttachments(raw);
    if (parsed === null) {
      continue;
    }
    const claimed = parsed.sandboxName !== undefined && !sandboxOwners.has(parsed.sandboxName);
    if (parsed.sandboxName !== undefined) {
      if (claimed) {
        sandboxOwners.add(parsed.sandboxName);
      } else if (parsed.artifacts.length === 0) {
        continue;
      }
    }
    if (claimed) {
      sessions[sessionId] = parsed;
    } else {
      sessions[sessionId] = { artifacts: parsed.artifacts };
    }
  }
  return { sessions };
}

function withSession(
  state: AttachmentsState,
  sessionId: string,
  entry: SessionAttachments,
): AttachmentsState {
  const sessions: Record<string, SessionAttachments> = {};
  for (const [id, existing] of Object.entries(state.sessions)) {
    if (id === sessionId) {
      continue;
    }
    sessions[id] = existing;
  }
  if (entry.artifacts.length > 0 || entry.sandboxName !== undefined) {
    sessions[sessionId] = entry;
  }
  return { sessions };
}

export function upsertSessionArtifact(
  state: AttachmentsState,
  sessionId: string,
  artifact: Artifact,
): AttachmentsState {
  const current = state.sessions[sessionId];
  const artifacts = upsertArtifact(current?.artifacts ?? [], artifact);
  return withSession(state, sessionId, {
    ...(current?.sandboxName !== undefined ? { sandboxName: current.sandboxName } : {}),
    artifacts,
  });
}

export function setSessionSandboxName(
  state: AttachmentsState,
  sessionId: string,
  sandboxName: string,
): AttachmentsState | null {
  if (!SANDBOX_NAME_PATTERN.test(sandboxName)) {
    return null;
  }
  for (const [id, entry] of Object.entries(state.sessions)) {
    if (id !== sessionId && entry.sandboxName === sandboxName) {
      return null;
    }
  }
  const current = state.sessions[sessionId];
  return withSession(state, sessionId, {
    artifacts: current?.artifacts ?? [],
    sandboxName,
  });
}

export function clearSessionSandboxName(
  state: AttachmentsState,
  sessionId: string,
): AttachmentsState {
  const current = state.sessions[sessionId];
  if (current?.sandboxName === undefined) {
    return state;
  }
  return withSession(state, sessionId, { artifacts: current.artifacts });
}

export function artifactsSnapshot(state: AttachmentsState): ArtifactSnapshot {
  const sessions: Record<string, readonly Artifact[]> = {};
  for (const [sessionId, entry] of Object.entries(state.sessions)) {
    if (entry.artifacts.length > 0) {
      sessions[sessionId] = [...entry.artifacts];
    }
  }
  return { sessions };
}

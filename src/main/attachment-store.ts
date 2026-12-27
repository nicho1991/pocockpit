import { parseArtifact } from '../shared/artifact';
import type { Artifact } from '../shared/artifact';
import {
  artifactsSnapshot,
  clearSessionSandboxName,
  EMPTY_ATTACHMENTS,
  parseAttachmentsState,
  setSessionSandboxName,
  upsertSessionArtifact,
} from '../shared/attachment-store';
import type { ArtifactSnapshot, AttachmentsState } from '../shared/attachment-store';
import type { AppStateStore } from './app-state';

export type AttachmentStoreErrorLogger = (message: string, error: unknown) => void;

export interface AttachmentStoreOptions {
  readonly appState: AppStateStore;
  readonly logError?: AttachmentStoreErrorLogger;
}

export interface AttachmentStore {
  getAttachments(): AttachmentsState;
  getArtifacts(sessionId: string): readonly Artifact[];
  getArtifactSnapshot(): ArtifactSnapshot;
  getSandboxName(sessionId: string): string | null;
  publishArtifact(sessionId: string, artifact: Artifact): readonly Artifact[];
  attachSandbox(sessionId: string, sandboxName: string): boolean;
  detachSandbox(sessionId: string): boolean;
  flush(): Promise<void>;
}

function logAttachmentError(message: string, error: unknown): void {
  console.error(`Pocockpit attachment store: ${message}`, error);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function createAttachmentStore(options: AttachmentStoreOptions): AttachmentStore {
  const logError = options.logError ?? logAttachmentError;
  const loaded = options.appState.getAttachments();
  let state: AttachmentsState =
    loaded === null ? EMPTY_ATTACHMENTS : (parseAttachmentsState(loaded) ?? EMPTY_ATTACHMENTS);
  let pending: Promise<void> = Promise.resolve();

  const persist = (next: AttachmentsState): void => {
    pending = pending.then(() => {
      try {
        options.appState.saveAttachments(next);
      } catch (error: unknown) {
        logError('failed to persist attachments to app state', error);
      }
    });
  };

  return {
    getAttachments() {
      return state;
    },
    getArtifacts(sessionId) {
      return state.sessions[sessionId]?.artifacts ?? [];
    },
    getArtifactSnapshot() {
      return artifactsSnapshot(state);
    },
    getSandboxName(sessionId) {
      return state.sessions[sessionId]?.sandboxName ?? null;
    },
    publishArtifact(sessionId, artifact) {
      const parsed = parseArtifact(artifact);
      if (!isNonEmptyString(sessionId) || parsed === null) {
        return state.sessions[sessionId]?.artifacts ?? [];
      }
      state = upsertSessionArtifact(state, sessionId, parsed);
      persist(state);
      return state.sessions[sessionId]?.artifacts ?? [];
    },
    attachSandbox(sessionId, sandboxName) {
      if (!isNonEmptyString(sessionId)) {
        return false;
      }
      const next = setSessionSandboxName(state, sessionId, sandboxName);
      if (next === null) {
        return false;
      }
      state = next;
      persist(state);
      return true;
    },
    detachSandbox(sessionId) {
      const current = state.sessions[sessionId];
      if (current?.sandboxName === undefined) {
        return false;
      }
      state = clearSessionSandboxName(state, sessionId);
      persist(state);
      return true;
    },
    flush() {
      return pending;
    },
  };
}

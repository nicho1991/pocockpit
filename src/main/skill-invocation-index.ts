import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  SKILL_INVOCATIONS_STATE_VERSION,
  aggregateInvocationCounts,
  applyTranscriptChunk,
  parseSkillInvocationsState,
} from '../shared/skill-invocations';
import type {
  SessionInvocationCacheRecord,
  SkillInvocationsState,
} from '../shared/skill-invocations';
import type { SkillInvocationCounts } from '../shared/skills';
import type { AppStateStore } from './app-state';

export const DEFAULT_INVOCATION_REFRESH_DEBOUNCE_MS = 350;

export interface InvocationCatalogSession {
  readonly id: string;
  readonly path: string;
}

export interface SkillInvocationIndexFs {
  fileSize(path: string): number | null;
  readRange(path: string, start: number, end: number): string | null;
  findSessionFile(sessionId: string): string | null;
}

export function createNodeSkillInvocationFs(fallbackRoot: string | null): SkillInvocationIndexFs {
  const fs: SkillInvocationIndexFs = {
    fileSize(path: string): number | null {
      try {
        const stat = statSync(path);
        return stat.isFile() ? stat.size : null;
      } catch {
        return null;
      }
    },
    readRange(path: string, start: number, end: number): string | null {
      if (end <= start) {
        return '';
      }
      let fd: number | null = null;
      try {
        fd = openSync(path, 'r');
        const length = end - start;
        const buffer = Buffer.alloc(length);
        const bytesRead = readSync(fd, buffer, 0, length, start);
        return buffer.subarray(0, bytesRead).toString('utf8');
      } catch {
        return null;
      } finally {
        if (fd !== null) {
          try {
            closeSync(fd);
          } catch {
            // Ignore close failures on a hot transcript read.
          }
        }
      }
    },
    findSessionFile(sessionId: string): string | null {
      if (fallbackRoot === null || sessionId.length === 0) {
        return null;
      }
      let directories: string[];
      try {
        directories = readdirSync(fallbackRoot);
      } catch {
        return null;
      }
      for (const directory of directories) {
        const candidateDir = join(fallbackRoot, directory);
        let files: string[];
        try {
          if (!statSync(candidateDir).isDirectory()) {
            continue;
          }
          files = readdirSync(candidateDir);
        } catch {
          continue;
        }
        for (const file of files) {
          if (file === `${sessionId}.jsonl` || file.endsWith(`_${sessionId}.jsonl`)) {
            const candidate = join(candidateDir, file);
            if (fs.fileSize(candidate) !== null) {
              return candidate;
            }
          }
        }
      }
      return null;
    },
  };
  return fs;
}

export interface SkillInvocationIndexOptions {
  readonly appState: Pick<AppStateStore, 'getSkillInvocations' | 'saveSkillInvocations'>;
  readonly getCatalogSessions: () => readonly InvocationCatalogSession[];
  readonly getKnownSkillPaths?: () => ReadonlyMap<string, string>;
  readonly fs?: SkillInvocationIndexFs;
  readonly now?: () => number;
  readonly debounceMs?: number;
  readonly onCountsChanged?: (counts: Readonly<Record<string, SkillInvocationCounts>>) => void;
}

export interface SkillInvocationIndex {
  getCounts(): Readonly<Record<string, SkillInvocationCounts>>;
  ensureCounts(): Promise<Readonly<Record<string, SkillInvocationCounts>>>;
  refresh(): Promise<Readonly<Record<string, SkillInvocationCounts>>>;
  notifyTranscriptAppended(sessionId: string, sessionFile?: string): void;
  notifyCatalogChanged(): void;
  dispose(): void;
}

function emptyState(): SkillInvocationsState {
  return { version: SKILL_INVOCATIONS_STATE_VERSION, sessions: {} };
}

function countsEqual(
  left: Readonly<Record<string, SkillInvocationCounts>>,
  right: Readonly<Record<string, SkillInvocationCounts>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    const a = left[key];
    const b = right[key];
    if (a === undefined || b === undefined) {
      return false;
    }
    if (
      a.last30.explicit !== b.last30.explicit ||
      a.last30.agentLoaded !== b.last30.agentLoaded ||
      a.allTime.explicit !== b.allTime.explicit ||
      a.allTime.agentLoaded !== b.allTime.agentLoaded
    ) {
      return false;
    }
  }
  return true;
}

function recordsEqual(
  left: SessionInvocationCacheRecord | null,
  right: SessionInvocationCacheRecord,
): boolean {
  return left !== null && JSON.stringify(left) === JSON.stringify(right);
}

function catalogSessionList(
  sessions: readonly InvocationCatalogSession[],
): readonly InvocationCatalogSession[] {
  const seen = new Set<string>();
  const list: InvocationCatalogSession[] = [];
  for (const session of sessions) {
    const id = typeof session.id === 'string' ? session.id.trim() : '';
    const sessionPath = typeof session.path === 'string' ? session.path.trim() : '';
    if (id.length === 0 || sessionPath.length === 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    list.push({ id, path: sessionPath });
  }
  return list;
}

export function createSkillInvocationIndex(
  options: SkillInvocationIndexOptions,
): SkillInvocationIndex {
  const fs = options.fs ?? createNodeSkillInvocationFs(null);
  const now = options.now ?? (() => Date.now());
  const debounceMs = options.debounceMs ?? DEFAULT_INVOCATION_REFRESH_DEBOUNCE_MS;
  const getKnownSkillPaths = options.getKnownSkillPaths ?? (() => new Map<string, string>());

  let state: SkillInvocationsState =
    parseSkillInvocationsState(options.appState.getSkillInvocations()) ?? emptyState();
  let publishedCounts = aggregateInvocationCounts(state.sessions, now());
  let initialized = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingFullRefresh = false;
  let pendingActivity = new Map<string, string | undefined>();
  let queue: Promise<unknown> = Promise.resolve();

  const serialize = <T>(task: () => T): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const save = (): void => {
    try {
      options.appState.saveSkillInvocations(state);
    } catch (error) {
      console.error('[pocockpit] failed to save the skill invocation cache:', error);
    }
  };

  const resolveTranscript = (
    session: InvocationCatalogSession,
    existing: SessionInvocationCacheRecord | null,
  ): { readonly path: string; readonly size: number } | null => {
    const candidates = [session.path];
    if (existing !== null && existing.path !== session.path) {
      candidates.push(existing.path);
    }
    for (const candidate of candidates) {
      const size = fs.fileSize(candidate);
      if (size !== null) {
        return { path: candidate, size };
      }
    }
    const fallback = fs.findSessionFile(session.id);
    if (fallback === null) {
      return null;
    }
    const size = fs.fileSize(fallback);
    return size === null ? null : { path: fallback, size };
  };

  const scanSession = (
    session: InvocationCatalogSession,
    existing: SessionInvocationCacheRecord | null,
    knownSkillPaths: ReadonlyMap<string, string>,
    nowMs: number,
  ): { readonly record: SessionInvocationCacheRecord | null; readonly changed: boolean } => {
    const transcript = resolveTranscript(session, existing);
    if (transcript === null) {
      return { record: existing, changed: false };
    }
    let current: SessionInvocationCacheRecord | null =
      existing?.path === transcript.path ? existing : null;
    if (current !== null && transcript.size < current.processedBytes) {
      current = null;
    }
    const startOffset = current?.processedBytes ?? 0;
    if (current !== null && transcript.size === startOffset) {
      return { record: current, changed: false };
    }
    if (current === null && transcript.size === 0) {
      const empty: SessionInvocationCacheRecord = {
        path: transcript.path,
        processedBytes: 0,
        nextTurn: 0,
        events: [],
      };
      return { record: empty, changed: !recordsEqual(existing, empty) };
    }
    const chunk = fs.readRange(transcript.path, startOffset, transcript.size);
    if (chunk === null) {
      return { record: existing, changed: false };
    }
    const next = applyTranscriptChunk(current, chunk, {
      sessionPath: transcript.path,
      knownSkillPaths,
      nowMs,
    });
    return { record: next, changed: !recordsEqual(existing, next) };
  };

  const scan = (full: boolean, targets?: readonly InvocationCatalogSession[]): boolean => {
    const knownSkillPaths = getKnownSkillPaths();
    const nowMs = now();
    const list = targets ?? catalogSessionList(options.getCatalogSessions());
    const nextSessions: Record<string, SessionInvocationCacheRecord> = full
      ? {}
      : { ...state.sessions };
    let changed = false;
    for (const session of list) {
      const existing = state.sessions[session.id] ?? null;
      const { record, changed: recordChanged } = scanSession(
        session,
        existing,
        knownSkillPaths,
        nowMs,
      );
      if (record !== null) {
        nextSessions[session.id] = record;
      }
      if (recordChanged) {
        changed = true;
      }
    }
    if (full) {
      const currentKeys = Object.keys(state.sessions);
      if (
        !changed &&
        (currentKeys.length !== Object.keys(nextSessions).length ||
          currentKeys.some((key) => !(key in nextSessions)))
      ) {
        changed = true;
      }
    }
    if (changed) {
      state = { version: SKILL_INVOCATIONS_STATE_VERSION, sessions: nextSessions };
      save();
    }
    return changed;
  };

  const publishCounts = (): Readonly<Record<string, SkillInvocationCounts>> => {
    const next = aggregateInvocationCounts(state.sessions, now());
    if (!countsEqual(publishedCounts, next)) {
      publishedCounts = next;
      options.onCountsChanged?.(next);
    }
    return next;
  };

  const runRefresh = (
    full: boolean,
    targets?: readonly InvocationCatalogSession[],
  ): Readonly<Record<string, SkillInvocationCounts>> => {
    scan(full, targets);
    initialized = true;
    return publishCounts();
  };

  const refresh = (): Promise<Readonly<Record<string, SkillInvocationCounts>>> =>
    serialize(() => runRefresh(true));

  const flushPending = (): void => {
    timer = null;
    if (disposed) {
      return;
    }
    const full = pendingFullRefresh;
    const activity = pendingActivity;
    pendingFullRefresh = false;
    pendingActivity = new Map();
    void serialize(() => {
      if (full) {
        return runRefresh(true);
      }
      const byId = new Map(
        catalogSessionList(options.getCatalogSessions()).map(
          (session) => [session.id, session] as const,
        ),
      );
      const targets: InvocationCatalogSession[] = [];
      for (const sessionId of activity.keys()) {
        const entry = byId.get(sessionId);
        if (entry !== undefined) {
          targets.push(entry);
        }
      }
      if (targets.length === 0) {
        return runRefresh(true);
      }
      return runRefresh(false, targets);
    }).catch(() => undefined);
  };

  const schedule = (): void => {
    if (disposed) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flushPending, debounceMs);
  };

  return {
    getCounts() {
      return aggregateInvocationCounts(state.sessions, now());
    },
    ensureCounts() {
      if (!initialized) {
        return refresh();
      }
      return Promise.resolve(aggregateInvocationCounts(state.sessions, now()));
    },
    refresh,
    notifyTranscriptAppended(sessionId: string, sessionFile?: string) {
      const id = sessionId.trim();
      if (id.length === 0) {
        return;
      }
      const existing = pendingActivity.get(id);
      pendingActivity.set(id, sessionFile ?? existing);
      schedule();
    },
    notifyCatalogChanged() {
      pendingFullRefresh = true;
      schedule();
    },
    dispose() {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingActivity = new Map();
      pendingFullRefresh = false;
    },
  };
}

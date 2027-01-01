import type { RetroSnapshot } from '../shared/bridge';
import {
  RETROS_STATE_VERSION,
  linkRedoneFollowUp,
  orderRetros,
  pendingRetroOf,
  resolveRetroRecord,
  retroAcceptedCount,
  serializeRetrosState,
  staleRetroRecord,
} from '../shared/retro';
import type {
  PendingRetro,
  RetroAddition,
  RetroHandoffRecord,
  RetroRecord,
  RetroResolution,
  RetrosState,
} from '../shared/retro';
import type { AppStateStore } from './app-state';

export type RetroStoreErrorLogger = (message: string, error: unknown) => void;

export interface RetroStoreOptions {
  readonly appState?: AppStateStore;
  readonly now?: () => string;
  readonly logError?: RetroStoreErrorLogger;
}

export interface RetroStore {
  snapshot(sessionId: string): RetroSnapshot;
  pendingRecord(sessionId: string): RetroRecord | null;
  recordPending(sessionId: string, pending: PendingRetro): RetroRecord;
  resolve(
    sessionId: string,
    id: string,
    outcome: 'Dismissed' | 'Submitted' | 'Redone',
    fixes?: readonly string[],
    remarks?: string,
    additions?: readonly RetroAddition[],
    handoff?: RetroHandoffRecord,
  ): RetroRecord | null;
  markStale(sessionId: string, id?: string): RetroRecord[];
  onChanged(listener: (snapshot: RetroSnapshot) => void): () => void;
}

function logRetroStoreError(message: string, error: unknown): void {
  console.error(`Pocockpit Retro store: ${message}`, error);
}

function pendingToRecord(pending: PendingRetro): RetroRecord {
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    items: pending.items.map((item) => ({
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
      ...(item.acceptedFix !== undefined ? { acceptedFix: item.acceptedFix } : {}),
    })),
    createdAt: pending.createdAt,
  };
}

export function createRetroStore(options: RetroStoreOptions): RetroStore {
  const logError = options.logError ?? logRetroStoreError;
  const appState = options.appState;
  const now = options.now ?? (() => new Date().toISOString());
  const loaded = appState === undefined ? null : appState.getRetros();
  let state: RetrosState = loaded ?? {
    version: RETROS_STATE_VERSION,
    sessions: {},
  };
  const listeners = new Set<(snapshot: RetroSnapshot) => void>();

  const recordsFor = (sessionId: string): readonly RetroRecord[] => state.sessions[sessionId] ?? [];

  const snapshotFor = (sessionId: string): RetroSnapshot => ({
    sessionId,
    records: orderRetros(recordsFor(sessionId)),
  });

  const persist = (): void => {
    if (appState === undefined) {
      return;
    }
    try {
      appState.saveRetros(serializeRetrosState(state));
    } catch (error: unknown) {
      logError('failed to persist Retros to app state', error);
    }
  };

  const emit = (sessionId: string): void => {
    const snapshot = snapshotFor(sessionId);
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  };

  const replaceSessionRecords = (sessionId: string, records: readonly RetroRecord[]): void => {
    state = { ...state, sessions: { ...state.sessions, [sessionId]: records } };
  };

  return {
    snapshot(sessionId) {
      return snapshotFor(sessionId);
    },
    pendingRecord(sessionId) {
      return pendingRetroOf(recordsFor(sessionId));
    },
    recordPending(sessionId, pending) {
      const records = recordsFor(sessionId);
      const existing = records.find((record) => record.id === pending.id);
      if (existing !== undefined) {
        return existing;
      }
      const timestamp = now();
      const superseded = records.map((record) =>
        record.status === 'Pending' ? staleRetroRecord(record, timestamp) : record,
      );
      const record = pendingToRecord(pending);
      replaceSessionRecords(sessionId, [...linkRedoneFollowUp(superseded, pending.id), record]);
      persist();
      emit(sessionId);
      return record;
    },
    resolve(sessionId, id, outcome, fixes, remarks, additions, handoff) {
      const records = recordsFor(sessionId);
      const index = records.findIndex((record) => record.id === id && record.status === 'Pending');
      if (index === -1) {
        return null;
      }
      const current = records[index];
      if (current === undefined) {
        return null;
      }
      if (outcome === 'Submitted') {
        if ((current.additions?.length ?? 0) > 0 || (additions?.length ?? 0) > 0) {
          return null;
        }
        if (
          handoff === undefined ||
          handoff.path.trim().length === 0 ||
          handoff.document.trim().length === 0
        ) {
          return null;
        }
      }
      const resolution: RetroResolution = {
        outcome,
        ...(fixes !== undefined ? { fixes } : {}),
        ...(remarks !== undefined ? { remarks } : {}),
        ...(additions !== undefined ? { additions } : {}),
        ...(handoff !== undefined ? { handoff } : {}),
      };
      const resolved = resolveRetroRecord(current, resolution, now());
      if (outcome === 'Submitted' && retroAcceptedCount(resolved) === 0) {
        return null;
      }
      const nextRecords = [...records];
      nextRecords[index] = resolved;
      replaceSessionRecords(sessionId, nextRecords);
      persist();
      emit(sessionId);
      return resolved;
    },
    markStale(sessionId, id) {
      const records = recordsFor(sessionId);
      const hasMatch = records.some(
        (record) => record.status === 'Pending' && (id === undefined || record.id === id),
      );
      if (!hasMatch) {
        return [];
      }
      const timestamp = now();
      const changed: RetroRecord[] = [];
      const nextRecords = records.map((record) => {
        if (record.status !== 'Pending' || (id !== undefined && record.id !== id)) {
          return record;
        }
        const stale = staleRetroRecord(record, timestamp);
        changed.push(stale);
        return stale;
      });
      replaceSessionRecords(sessionId, nextRecords);
      persist();
      emit(sessionId);
      return changed;
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

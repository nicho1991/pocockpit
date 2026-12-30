import {
  orderQuestionnaires,
  pendingQuestionnaireOf,
  resolveQuestionnaireRecord,
  serializeQuestionnairesState,
  staleQuestionnaireRecord,
} from '../shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireRecord,
  QuestionnaireResolution,
  QuestionnairesState,
} from '../shared/questionnaire';
import { QUESTIONNAIRES_STATE_VERSION } from '../shared/questionnaire';
import type { QuestionnaireSnapshot } from '../shared/bridge';
import type { AppStateStore } from './app-state';

export type QuestionnaireStoreErrorLogger = (message: string, error: unknown) => void;

export interface QuestionnaireStoreOptions {
  readonly appState?: AppStateStore;
  readonly now?: () => string;
  readonly logError?: QuestionnaireStoreErrorLogger;
}

export interface QuestionnaireStore {
  snapshot(sessionId: string): QuestionnaireSnapshot;
  pendingRecord(sessionId: string): QuestionnaireRecord | null;
  recordPending(sessionId: string, pending: PendingQuestionnaire): QuestionnaireRecord;
  resolve(
    sessionId: string,
    id: string,
    outcome: 'Answered' | 'Dismissed',
    answers?: readonly string[],
    remarks?: string,
  ): QuestionnaireRecord | null;
  markStale(sessionId: string, id?: string): QuestionnaireRecord[];
  onChanged(listener: (snapshot: QuestionnaireSnapshot) => void): () => void;
}

function logQuestionnaireStoreError(message: string, error: unknown): void {
  console.error(`Pocockpit Questionnaire store: ${message}`, error);
}

function pendingToRecord(pending: PendingQuestionnaire): QuestionnaireRecord {
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    questions: pending.questions.map((question) => ({
      prompt: question.prompt,
      ...(question.recommendation !== undefined ? { recommendation: question.recommendation } : {}),
    })),
    createdAt: pending.createdAt,
  };
}

export function createQuestionnaireStore(options: QuestionnaireStoreOptions): QuestionnaireStore {
  const logError = options.logError ?? logQuestionnaireStoreError;
  const appState = options.appState;
  const now = options.now ?? (() => new Date().toISOString());
  const loaded = appState === undefined ? null : appState.getQuestionnaires();
  let state: QuestionnairesState = loaded ?? {
    version: QUESTIONNAIRES_STATE_VERSION,
    sessions: {},
  };
  const listeners = new Set<(snapshot: QuestionnaireSnapshot) => void>();

  const recordsFor = (sessionId: string): readonly QuestionnaireRecord[] =>
    state.sessions[sessionId] ?? [];

  const snapshotFor = (sessionId: string): QuestionnaireSnapshot => ({
    sessionId,
    records: orderQuestionnaires(recordsFor(sessionId)),
  });

  const persist = (): void => {
    if (appState === undefined) {
      return;
    }
    try {
      appState.saveQuestionnaires(serializeQuestionnairesState(state));
    } catch (error: unknown) {
      logError('failed to persist Questionnaires to app state', error);
    }
  };

  const emit = (sessionId: string): void => {
    const snapshot = snapshotFor(sessionId);
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  };

  const replaceSessionRecords = (
    sessionId: string,
    records: readonly QuestionnaireRecord[],
  ): void => {
    state = { ...state, sessions: { ...state.sessions, [sessionId]: records } };
  };

  return {
    snapshot(sessionId) {
      return snapshotFor(sessionId);
    },
    pendingRecord(sessionId) {
      return pendingQuestionnaireOf(recordsFor(sessionId));
    },
    recordPending(sessionId, pending) {
      const existing = recordsFor(sessionId).find((record) => record.id === pending.id);
      if (existing !== undefined) {
        return existing;
      }
      const record = pendingToRecord(pending);
      replaceSessionRecords(sessionId, [...recordsFor(sessionId), record]);
      persist();
      emit(sessionId);
      return record;
    },
    resolve(sessionId, id, outcome, answers, remarks) {
      const records = recordsFor(sessionId);
      const index = records.findIndex((record) => record.id === id && record.status === 'Pending');
      if (index === -1) {
        return null;
      }
      const current = records[index];
      if (current === undefined) {
        return null;
      }
      const resolution: QuestionnaireResolution = {
        outcome,
        ...(answers !== undefined ? { answers } : {}),
        ...(remarks !== undefined ? { remarks } : {}),
      };
      const resolved = resolveQuestionnaireRecord(current, resolution, now());
      const nextRecords = [...records];
      nextRecords[index] = resolved;
      replaceSessionRecords(sessionId, nextRecords);
      persist();
      emit(sessionId);
      return resolved;
    },
    markStale(sessionId, id) {
      const records = recordsFor(sessionId);
      // Only still-Pending records can become Stale; resolved history stays immutable.
      const hasMatch = records.some(
        (record) => record.status === 'Pending' && (id === undefined || record.id === id),
      );
      if (!hasMatch) {
        return [];
      }
      const timestamp = now();
      const changed: QuestionnaireRecord[] = [];
      const nextRecords = records.map((record) => {
        if (record.status !== 'Pending' || (id !== undefined && record.id !== id)) {
          return record;
        }
        const stale = staleQuestionnaireRecord(record, timestamp);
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

import { randomUUID } from 'node:crypto';

import {
  CONVERSATION_MESSAGE_FORMAT,
  CONVERSATION_SILENT_TURN_TEXT,
  CONVERSATIONS_STATE_VERSION,
  buildConversationEntries,
  metersEqual,
  serializeConversationsState,
  toResolvedQuestionnaireEntry,
} from '../shared/conversation';
import type {
  ConversationMessageKind,
  ConversationMeter,
  ConversationRecord,
  ConversationSnapshot,
  ConversationsState,
  LegacyTurn,
  ResolvedQuestionnaireEntry,
} from '../shared/conversation';
import { pendingQuestionnaireOf, toPendingQuestionnaire } from '../shared/questionnaire';
import type { PendingQuestionnaire } from '../shared/questionnaire';
import type { AppStateStore } from './app-state';
import type { QuestionnaireStore } from './questionnaire-store';

export type ConversationStoreErrorLogger = (message: string, error: unknown) => void;

export interface ConversationStoreOptions {
  readonly appState?: AppStateStore;
  readonly now?: () => string;
  readonly logError?: ConversationStoreErrorLogger;
  readonly questionnaires?: QuestionnaireStore;
}

export interface AppendConversationMessageInput {
  readonly kind: ConversationMessageKind;
  readonly text: string;
}

export interface ConversationRuntimePatch {
  readonly working?: boolean;
  readonly meter?: ConversationMeter | null;
}

export interface ConversationStore {
  snapshot(sessionId: string): ConversationSnapshot;
  appendMessage(
    sessionId: string,
    message: AppendConversationMessageInput,
  ): ConversationRecord | null;
  appendSilentTurn(sessionId: string): ConversationRecord;
  setRuntime(sessionId: string, patch: ConversationRuntimePatch): void;
  setLegacy(sessionId: string, turns: readonly LegacyTurn[]): void;
  records(sessionId: string): readonly ConversationRecord[];
  onChanged(listener: (snapshot: ConversationSnapshot) => void): () => void;
  dispose(): void;
}

function logConversationStoreError(message: string, error: unknown): void {
  console.error(`Pocockpit Conversation store: ${message}`, error);
}

interface SessionRuntimeState {
  readonly working: boolean;
  readonly meter: ConversationMeter | null;
  readonly legacyTurns: readonly LegacyTurn[];
}

const EMPTY_RUNTIME: SessionRuntimeState = { working: false, meter: null, legacyTurns: [] };

interface QuestionnairePart {
  readonly pending: PendingQuestionnaire | null;
  readonly resolved: readonly ResolvedQuestionnaireEntry[];
}

function legacyTurnsEqual(a: readonly LegacyTurn[], b: readonly LegacyTurn[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((turn, index) => {
    const other = b[index];
    return turn.role === other?.role && turn.text === other.text;
  });
}

export function createConversationStore(options: ConversationStoreOptions): ConversationStore {
  const logError = options.logError ?? logConversationStoreError;
  const appState = options.appState;
  const now = options.now ?? (() => new Date().toISOString());
  const questionnaires = options.questionnaires;
  const loaded = appState === undefined ? null : appState.getConversations();
  let state: ConversationsState = loaded ?? {
    version: CONVERSATIONS_STATE_VERSION,
    sessions: {},
  };
  const listeners = new Set<(snapshot: ConversationSnapshot) => void>();
  const runtimeStates = new Map<string, SessionRuntimeState>();

  const recordsFor = (sessionId: string): readonly ConversationRecord[] =>
    state.sessions[sessionId] ?? [];

  const runtimeFor = (sessionId: string): SessionRuntimeState =>
    runtimeStates.get(sessionId) ?? EMPTY_RUNTIME;

  const questionnairePartFor = (sessionId: string): QuestionnairePart => {
    const records = questionnaires?.snapshot(sessionId).records ?? [];
    const pendingRecord = pendingQuestionnaireOf(records);
    const pending = pendingRecord === null ? null : toPendingQuestionnaire(pendingRecord);
    const resolved: ResolvedQuestionnaireEntry[] = [];
    for (const record of records) {
      const entry = toResolvedQuestionnaireEntry(record);
      if (entry !== null) {
        resolved.push(entry);
      }
    }
    return { pending, resolved };
  };

  const snapshotFor = (sessionId: string): ConversationSnapshot => {
    const part = questionnairePartFor(sessionId);
    const runtime = runtimeFor(sessionId);
    return {
      sessionId,
      entries: buildConversationEntries(recordsFor(sessionId), part.resolved),
      pendingQuestionnaire: part.pending,
      pendingRetro: null,
      meter: runtime.meter,
      working: runtime.working,
      legacyTurns: [...runtime.legacyTurns],
      legacy: runtime.legacyTurns.length > 0,
    };
  };

  const persist = (): void => {
    if (appState === undefined) {
      return;
    }
    try {
      appState.saveConversations(serializeConversationsState(state));
    } catch (error: unknown) {
      logError('failed to persist Conversations to app state', error);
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
    records: readonly ConversationRecord[],
  ): void => {
    state = { ...state, sessions: { ...state.sessions, [sessionId]: records } };
  };

  const unsubscribeQuestionnaires = questionnaires?.onChanged((snapshot) => {
    emit(snapshot.sessionId);
  });

  return {
    snapshot(sessionId) {
      return snapshotFor(sessionId);
    },
    appendMessage(sessionId, message) {
      const text = message.text.trim();
      if (text.length === 0) {
        return null;
      }
      const record: ConversationRecord =
        message.kind === 'agentMessage'
          ? {
              id: randomUUID(),
              kind: 'agentMessage',
              text,
              createdAt: now(),
              format: CONVERSATION_MESSAGE_FORMAT,
            }
          : { id: randomUUID(), kind: 'humanMessage', text, createdAt: now() };
      replaceSessionRecords(sessionId, [...recordsFor(sessionId), record]);
      persist();
      emit(sessionId);
      return record;
    },
    appendSilentTurn(sessionId) {
      const record: ConversationRecord = {
        id: randomUUID(),
        kind: 'silentTurn',
        text: CONVERSATION_SILENT_TURN_TEXT,
        createdAt: now(),
      };
      replaceSessionRecords(sessionId, [...recordsFor(sessionId), record]);
      persist();
      emit(sessionId);
      return record;
    },
    setRuntime(sessionId, patch) {
      const current = runtimeFor(sessionId);
      const nextWorking = patch.working ?? current.working;
      const nextMeter = patch.meter !== undefined ? patch.meter : current.meter;
      if (nextWorking === current.working && metersEqual(current.meter, nextMeter)) {
        return;
      }
      runtimeStates.set(sessionId, {
        ...current,
        working: nextWorking,
        meter: nextMeter,
      });
      emit(sessionId);
    },
    setLegacy(sessionId, turns) {
      const current = runtimeFor(sessionId);
      if (legacyTurnsEqual(current.legacyTurns, turns)) {
        return;
      }
      runtimeStates.set(sessionId, {
        ...current,
        legacyTurns: turns.map((turn) => ({ role: turn.role, text: turn.text })),
      });
      emit(sessionId);
    },
    records(sessionId) {
      return [...recordsFor(sessionId)];
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      unsubscribeQuestionnaires?.();
      listeners.clear();
    },
  };
}

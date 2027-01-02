import { IDLE_HINT, QUEUE_HINT } from './queue';
import { parsePendingQuestionnaire, validateQuestionnaireParams } from './questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireInput,
  QuestionnaireRecord,
} from './questionnaire';
import { isRecord } from './record';

export const CONVERSATIONS_STATE_VERSION = 1;
export const TALK_MESSAGE_MAX_LENGTH = 8000;
export const CONVERSATION_MESSAGE_FORMAT = 'formatted' as const;

export const CONVERSATION_SILENT_TURN_TEXT =
  'The agent ended its turn without a conversation message.';

const RESOLVED_QUESTIONNAIRE_STATUSES = ['Answered', 'Dismissed', 'Stale'] as const;

export type ResolvedQuestionnaireStatus = (typeof RESOLVED_QUESTIONNAIRE_STATUSES)[number];

export type ConversationSendMode = 'send' | 'queue' | 'steer';

export function isConversationSendMode(value: unknown): value is ConversationSendMode {
  return value === 'send' || value === 'queue' || value === 'steer';
}

export type ConversationMessageFormat = typeof CONVERSATION_MESSAGE_FORMAT;
export type ConversationMessageKind = 'humanMessage' | 'agentMessage';
export type StoredConversationEntryKind = ConversationMessageKind | 'silentTurn';

export interface HumanMessageEntry {
  readonly id: string;
  readonly kind: 'humanMessage';
  readonly text: string;
  readonly createdAt: string;
}

export interface AgentMessageEntry {
  readonly id: string;
  readonly kind: 'agentMessage';
  readonly text: string;
  readonly createdAt: string;
  readonly format?: ConversationMessageFormat;
}

export interface SilentTurnEntry {
  readonly id: string;
  readonly kind: 'silentTurn';
  readonly text: string;
  readonly createdAt: string;
}

export type ConversationRecord = HumanMessageEntry | AgentMessageEntry | SilentTurnEntry;

export interface ResolvedQuestionnaireEntry {
  readonly id: string;
  readonly kind: 'resolvedQuestionnaire';
  readonly status: ResolvedQuestionnaireStatus;
  readonly questionCount: number;
  readonly resolvedAt: string;
}

export type ConversationEntry = ConversationRecord | ResolvedQuestionnaireEntry;
export type ConversationSnapshotEntry = ConversationEntry;

export interface LegacyTurn {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface ConversationsState {
  readonly version: typeof CONVERSATIONS_STATE_VERSION;
  readonly sessions: Readonly<Record<string, readonly ConversationRecord[]>>;
}

export interface PendingRetro {
  readonly id: string;
  readonly questionCount: number;
  readonly createdAt: string;
}

export interface ConversationMeter {
  readonly contextTokens: number | null;
  readonly contextWindow: number | null;
  readonly contextPercent: number | null;
  readonly sessionTokens: number;
}

export interface ConversationSnapshot {
  readonly sessionId: string;
  readonly entries: readonly ConversationSnapshotEntry[];
  readonly pendingQuestionnaire: PendingQuestionnaire | null;
  readonly pendingRetro: PendingRetro | null;
  readonly meter: ConversationMeter | null;
  readonly working: boolean;
  readonly legacyTurns: readonly LegacyTurn[];
  readonly legacy: boolean;
}

export const EMPTY_CONVERSATION_SNAPSHOT: ConversationSnapshot = {
  sessionId: '',
  entries: [],
  pendingQuestionnaire: null,
  pendingRetro: null,
  meter: null,
  working: false,
  legacyTurns: [],
  legacy: false,
};

export function metersEqual(a: ConversationMeter | null, b: ConversationMeter | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return (
    a.contextTokens === b.contextTokens &&
    a.contextWindow === b.contextWindow &&
    a.contextPercent === b.contextPercent &&
    a.sessionTokens === b.sessionTokens
  );
}

export const CONVERSATION_COPY = {
  tabLabel: 'Conversation',
  humanLabel: 'You',
  agentLabel: 'Agent',
  legacyLabel: 'Legacy transcript · Earlier turn · read-only',
  working: 'Working…',
  empty: 'No conversation yet',
  emptyBody:
    'Messages you and the agent write will show up here. The agent\u2019s work still runs in Terminal.',
  composerPlaceholder: 'Describe what should happen next…',
  bootingPlaceholder: 'Booting Session…',
  pendingQuestionnaireHeader: 'Pending Questionnaire',
  pendingRetroHeader: 'Pending Retro',
  answerInFeedback: 'Answer in Feedback',
  openRetroInFeedback: 'Open Retro in Feedback',
  retroSummary: '3 reflection questions · ready when you are',
  viewInFeedback: 'View in Feedback →',
  silentTurn: CONVERSATION_SILENT_TURN_TEXT,
  contextUnavailable: 'Context unavailable',
  idleHint: IDLE_HINT,
  queueHint: QUEUE_HINT,
} as const;

export interface TalkMessageInput {
  readonly mode: 'message';
  readonly text: string;
}

export interface TalkQuestionnaireInput extends QuestionnaireInput {
  readonly mode: 'questionnaire';
}

export type TalkInput = TalkMessageInput | TalkQuestionnaireInput;

export type ValidateTalkParamsResult =
  { readonly ok: true; readonly value: TalkInput } | { readonly ok: false; readonly error: string };

export function validateTalkParams(raw: unknown): ValidateTalkParamsResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'talk input must be an object.' };
  }
  const mode = raw['mode'];
  if (mode === undefined) {
    return {
      ok: false,
      error: 'talk requires a mode of "message", "questionnaire" or "retro".',
    };
  }
  if (mode !== 'message' && mode !== 'questionnaire' && mode !== 'retro') {
    return {
      ok: false,
      error: 'talk mode must be "message", "questionnaire" or "retro".',
    };
  }
  if (mode === 'retro') {
    return {
      ok: false,
      error: 'talk mode "retro" is not available yet; Retro work has not landed.',
    };
  }
  if (mode === 'message') {
    const rawText = raw['text'];
    if (typeof rawText !== 'string' || rawText.trim().length === 0) {
      return { ok: false, error: 'talk message text must be a non-empty string.' };
    }
    const text = rawText.trim();
    if (text.length > TALK_MESSAGE_MAX_LENGTH) {
      return {
        ok: false,
        error: `talk message text must be at most ${String(TALK_MESSAGE_MAX_LENGTH)} characters.`,
      };
    }
    return { ok: true, value: { mode: 'message', text } };
  }
  const validated = validateQuestionnaireParams(raw);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }
  return { ok: true, value: { mode: 'questionnaire', ...validated.value } };
}

function nonEmptyText(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return undefined;
  }
  return value;
}

function isResolvedQuestionnaireStatus(value: unknown): value is ResolvedQuestionnaireStatus {
  return RESOLVED_QUESTIONNAIRE_STATUSES.some((status) => status === value);
}

function isStoredKind(value: unknown): value is StoredConversationEntryKind {
  return value === 'humanMessage' || value === 'agentMessage' || value === 'silentTurn';
}

export function parseConversationRecord(value: unknown): ConversationRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  const kind = value['kind'];
  const rawText = value['text'];
  const createdAt = nonEmptyText(value['createdAt']);
  if (id === undefined || !isStoredKind(kind) || createdAt === undefined) {
    return null;
  }
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return null;
  }
  if (kind === 'agentMessage' && value['format'] === CONVERSATION_MESSAGE_FORMAT) {
    return { id, kind, text: rawText, createdAt, format: CONVERSATION_MESSAGE_FORMAT };
  }
  return { id, kind, text: rawText, createdAt };
}

export function parseResolvedQuestionnaireEntry(value: unknown): ResolvedQuestionnaireEntry | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  const status = value['status'];
  const questionCount = value['questionCount'];
  const resolvedAt = nonEmptyText(value['resolvedAt']);
  if (id === undefined || !isResolvedQuestionnaireStatus(status) || resolvedAt === undefined) {
    return null;
  }
  if (typeof questionCount !== 'number' || !Number.isInteger(questionCount) || questionCount < 1) {
    return null;
  }
  return { id, kind: 'resolvedQuestionnaire', status, questionCount, resolvedAt };
}

function parseConversationEntry(value: unknown): ConversationEntry | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['kind'] === 'resolvedQuestionnaire') {
    return parseResolvedQuestionnaireEntry(value);
  }
  return parseConversationRecord(value);
}

export function parseConversationsState(value: unknown): ConversationsState | null {
  if (!isRecord(value) || value['version'] !== CONVERSATIONS_STATE_VERSION) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, ConversationRecord[]> = {};
  for (const [sessionId, rawRecords] of Object.entries(rawSessions)) {
    if (sessionId.length === 0 || !Array.isArray(rawRecords)) {
      continue;
    }
    const records: ConversationRecord[] = [];
    const seen = new Set<string>();
    for (const entry of rawRecords) {
      const record = parseConversationRecord(entry);
      if (record === null || seen.has(record.id)) {
        continue;
      }
      seen.add(record.id);
      records.push(record);
    }
    if (records.length > 0) {
      sessions[sessionId] = records;
    }
  }
  return { version: CONVERSATIONS_STATE_VERSION, sessions };
}

function storedConversationRecord(record: ConversationRecord): ConversationRecord {
  if (record.kind === 'agentMessage' && record.format !== undefined) {
    return {
      id: record.id,
      kind: record.kind,
      text: record.text,
      createdAt: record.createdAt,
      format: record.format,
    };
  }
  return {
    id: record.id,
    kind: record.kind,
    text: record.text,
    createdAt: record.createdAt,
  };
}

export function serializeConversationsState(state: ConversationsState): ConversationsState {
  const sessions: Record<string, ConversationRecord[]> = {};
  for (const [sessionId, records] of Object.entries(state.sessions)) {
    if (sessionId.length === 0 || records.length === 0) {
      continue;
    }
    sessions[sessionId] = records.map(storedConversationRecord);
  }
  return { version: CONVERSATIONS_STATE_VERSION, sessions };
}

export function toResolvedQuestionnaireEntry(
  record: QuestionnaireRecord,
): ResolvedQuestionnaireEntry | null {
  if (record.status === 'Pending') {
    return null;
  }
  return {
    id: record.id,
    kind: 'resolvedQuestionnaire',
    status: record.status,
    questionCount: record.questions.length,
    resolvedAt: record.resolvedAt ?? record.createdAt,
  };
}

function parseTimestamp(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function compareTimestamps(a: string, b: string): number {
  const aTime = parseTimestamp(a);
  const bTime = parseTimestamp(b);
  if (aTime !== null && bTime !== null) {
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    return 0;
  }
  if (aTime !== null) {
    return -1;
  }
  if (bTime !== null) {
    return 1;
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

interface IndexedEntry<T> {
  readonly entry: T;
  readonly at: string;
  readonly index: number;
}

function sortByTimestamp<T>(entries: readonly IndexedEntry<T>[]): IndexedEntry<T>[] {
  return [...entries].sort((a, b) => compareTimestamps(a.at, b.at) || a.index - b.index);
}

// Display order: chronological ascending by createdAt/resolvedAt; stored entries win ties over derived lines.
export function buildConversationEntries(
  records: readonly ConversationRecord[],
  resolved: readonly ResolvedQuestionnaireEntry[],
): ConversationSnapshotEntry[] {
  const stored = sortByTimestamp(
    records.map((entry, index) => ({ entry, at: entry.createdAt, index })),
  );
  const derived = sortByTimestamp(
    resolved.map((entry, index) => ({ entry, at: entry.resolvedAt, index })),
  );
  const result: ConversationSnapshotEntry[] = [];
  let storedIndex = 0;
  let derivedIndex = 0;
  while (storedIndex < stored.length && derivedIndex < derived.length) {
    const nextStored = stored[storedIndex];
    const nextDerived = derived[derivedIndex];
    if (nextStored === undefined || nextDerived === undefined) {
      break;
    }
    if (compareTimestamps(nextStored.at, nextDerived.at) <= 0) {
      result.push(nextStored.entry);
      storedIndex += 1;
    } else {
      result.push(nextDerived.entry);
      derivedIndex += 1;
    }
  }
  for (; storedIndex < stored.length; storedIndex += 1) {
    const nextStored = stored[storedIndex];
    if (nextStored !== undefined) {
      result.push(nextStored.entry);
    }
  }
  for (; derivedIndex < derived.length; derivedIndex += 1) {
    const nextDerived = derived[derivedIndex];
    if (nextDerived !== undefined) {
      result.push(nextDerived.entry);
    }
  }
  return result;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatClockTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function questionCountLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'question' : 'questions'}`;
}

const RESOLVED_STATUS_WORD: Readonly<Record<ResolvedQuestionnaireStatus, string>> = {
  Answered: 'answered',
  Dismissed: 'dismissed',
  Stale: 'stale',
};

export function formatResolvedQuestionnaireLine(entry: ResolvedQuestionnaireEntry): string {
  return `Questionnaire ${RESOLVED_STATUS_WORD[entry.status]} · ${questionCountLabel(entry.questionCount)} · ${formatClockTime(entry.resolvedAt)}`;
}

export function formatPendingRetroSummary(retro: PendingRetro): string {
  return `${String(retro.questionCount)} reflection ${retro.questionCount === 1 ? 'question' : 'questions'} · ready when you are`;
}

function trimDecimal(value: number, digits: number): string {
  const fixed = value.toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/u, '') : fixed;
}

export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  if (value < 1000) {
    return String(Math.round(value));
  }
  if (value < 100000) {
    return `${trimDecimal(value / 1000, 1)}k`;
  }
  if (value < 1_000_000) {
    const thousands = Math.round(value / 1000);
    return thousands >= 1000 ? '1M' : `${String(thousands)}k`;
  }
  if (value < 10_000_000) {
    return `${trimDecimal(value / 1_000_000, 2)}M`;
  }
  return `${String(Math.round(value / 1_000_000))}M`;
}

export interface ConversationMeterText {
  readonly contextText: string;
  readonly sessionText: string;
  readonly incomplete: boolean;
}

export function formatConversationMeter(meter: ConversationMeter): ConversationMeterText {
  const sessionText = `Session ${formatCompactTokens(meter.sessionTokens)} tokens`;
  const complete =
    meter.contextTokens !== null &&
    meter.contextWindow !== null &&
    meter.contextWindow > 0 &&
    meter.contextPercent !== null;
  if (!complete) {
    return {
      contextText: CONVERSATION_COPY.contextUnavailable,
      sessionText,
      incomplete: true,
    };
  }
  const contextText = `Context ${formatCompactTokens(meter.contextTokens)} / ${formatCompactTokens(meter.contextWindow)} · ${String(Math.round(meter.contextPercent))}%`;
  return { contextText, sessionText, incomplete: false };
}

export function parsePendingRetro(value: unknown): PendingRetro | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  const questionCount = value['questionCount'];
  const createdAt = nonEmptyText(value['createdAt']);
  if (id === undefined || createdAt === undefined) {
    return null;
  }
  if (typeof questionCount !== 'number' || !Number.isInteger(questionCount) || questionCount < 1) {
    return null;
  }
  return { id, questionCount, createdAt };
}

function isNullableCount(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

export function parseConversationMeter(value: unknown): ConversationMeter | null {
  if (!isRecord(value)) {
    return null;
  }
  const contextTokens = value['contextTokens'];
  const contextWindow = value['contextWindow'];
  const contextPercent = value['contextPercent'];
  const sessionTokens = value['sessionTokens'];
  if (
    !isNullableCount(contextTokens) ||
    !isNullableCount(contextWindow) ||
    !isNullableCount(contextPercent)
  ) {
    return null;
  }
  if (typeof sessionTokens !== 'number' || !Number.isFinite(sessionTokens) || sessionTokens < 0) {
    return null;
  }
  return { contextTokens, contextWindow, contextPercent, sessionTokens };
}

function parseLegacyTurn(value: unknown): LegacyTurn | null {
  if (!isRecord(value)) {
    return null;
  }
  const role = value['role'];
  const rawText = value['text'];
  if (role !== 'user' && role !== 'assistant') {
    return null;
  }
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return null;
  }
  return { role, text: rawText };
}

export function parseConversationSnapshot(value: unknown): ConversationSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const rawEntries = value['entries'];
  if (typeof sessionId !== 'string' || !Array.isArray(rawEntries)) {
    return null;
  }
  const entries: ConversationSnapshotEntry[] = [];
  for (const rawEntry of rawEntries) {
    const entry = parseConversationEntry(rawEntry);
    if (entry === null) {
      return null;
    }
    entries.push(entry);
  }

  let pendingQuestionnaire: PendingQuestionnaire | null = null;
  const rawPendingQuestionnaire = value['pendingQuestionnaire'];
  if (rawPendingQuestionnaire !== undefined && rawPendingQuestionnaire !== null) {
    const parsed = parsePendingQuestionnaire(rawPendingQuestionnaire);
    if (parsed === null) {
      return null;
    }
    pendingQuestionnaire = parsed;
  }

  let pendingRetro: PendingRetro | null = null;
  const rawPendingRetro = value['pendingRetro'];
  if (rawPendingRetro !== undefined && rawPendingRetro !== null) {
    const parsed = parsePendingRetro(rawPendingRetro);
    if (parsed === null) {
      return null;
    }
    pendingRetro = parsed;
  }

  let meter: ConversationMeter | null = null;
  const rawMeter = value['meter'];
  if (rawMeter !== undefined && rawMeter !== null) {
    const parsed = parseConversationMeter(rawMeter);
    if (parsed === null) {
      return null;
    }
    meter = parsed;
  }

  const rawWorking = value['working'];
  if (rawWorking !== undefined && typeof rawWorking !== 'boolean') {
    return null;
  }

  let legacyTurns: LegacyTurn[] = [];
  const rawLegacyTurns = value['legacyTurns'];
  if (rawLegacyTurns !== undefined) {
    if (!Array.isArray(rawLegacyTurns)) {
      return null;
    }
    const parsedTurns: LegacyTurn[] = [];
    for (const rawTurn of rawLegacyTurns) {
      const turn = parseLegacyTurn(rawTurn);
      if (turn === null) {
        return null;
      }
      parsedTurns.push(turn);
    }
    legacyTurns = parsedTurns;
  }

  const rawLegacy = value['legacy'];
  if (rawLegacy !== undefined && typeof rawLegacy !== 'boolean') {
    return null;
  }

  return {
    sessionId,
    entries,
    pendingQuestionnaire,
    pendingRetro,
    meter,
    working: rawWorking === true,
    legacyTurns,
    legacy: rawLegacy === true,
  };
}

import { orderQuestionnaires, questionnaireAnswerCount } from '../shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireRecord,
  QuestionnaireStatus,
} from '../shared/questionnaire';

export const QUESTIONNAIRE_COPY = {
  tabLabel: 'Questions',
  railTitle: 'Questionnaires',
  pendingHeader: 'Pending Questionnaire',
  emptyTitle: 'No Questionnaires yet.',
  emptyBody:
    "When the agent asks several questions at once, they'll show up here — pending first, answered ones listed under it.",
  answerPlaceholder: 'Leave blank to skip this question…',
  answerLabelPrefix: 'Answer to question ',
  remarksLabel: 'Remarks',
  remarksPlaceholder: 'Anything else about this Questionnaire (optional)…',
  recommendationLabel: 'Recommendation',
  useRecommendation: 'Use recommendation',
  submit: 'Submit',
  dismiss: 'Dismiss',
  readOnlyPrefix: 'Read-only record · ',
  skippedAnswer: 'Left blank — question skipped.',
  noRecommendation: 'No recommendation given.',
  staleNote: 'Superseded — the Session ended while this Questionnaire was pending.',
  dismissedNote: 'Dismissed — you skipped it without answering.',
} as const;

export interface QuestionnaireEntry {
  readonly id: string;
  readonly kind: 'pending' | 'history';
  readonly status: QuestionnaireStatus;
  readonly timestamp: string;
  readonly snippet: string;
  readonly questionCount: number;
  readonly meta: string;
  readonly pending?: PendingQuestionnaire;
  readonly record?: QuestionnaireRecord;
}

function questionCountLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'question' : 'questions'}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatQuestionnaireTimestamp(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `Today · ${time}`;
  }
  return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} · ${time}`;
}

function answerSummary(record: QuestionnaireRecord): string {
  if (record.status === 'Stale') {
    return 'superseded while pending';
  }
  if (record.status === 'Dismissed') {
    return 'skipped';
  }
  return `${String(questionnaireAnswerCount(record))} of ${String(record.questions.length)} answered`;
}

export function buildQuestionnaireEntries(
  pending: PendingQuestionnaire | null,
  records: readonly QuestionnaireRecord[],
): QuestionnaireEntry[] {
  const entries: QuestionnaireEntry[] = [];
  if (pending !== null) {
    const count = pending.questions.length;
    entries.push({
      id: pending.id,
      kind: 'pending',
      status: 'Pending',
      timestamp: formatQuestionnaireTimestamp(pending.createdAt),
      snippet: pending.questions[0]?.prompt ?? '',
      questionCount: count,
      meta: `${questionCountLabel(count)} · awaiting your answer`,
      pending,
    });
  }
  const history = orderQuestionnaires(
    records.filter((record) => record.status !== 'Pending' && pending?.id !== record.id),
  );
  for (const record of history) {
    const count = record.questions.length;
    entries.push({
      id: record.id,
      kind: 'history',
      status: record.status,
      timestamp: formatQuestionnaireTimestamp(record.resolvedAt ?? record.createdAt),
      snippet: record.questions[0]?.prompt ?? '',
      questionCount: count,
      meta: `${questionCountLabel(count)} · ${answerSummary(record)}`,
      record,
    });
  }
  return entries;
}

export function resolveQuestionnaireSelection(
  entries: readonly QuestionnaireEntry[],
  selectedId: string | null,
): string | null {
  if (entries.length === 0) {
    return null;
  }
  if (selectedId !== null && entries.some((entry) => entry.id === selectedId)) {
    return selectedId;
  }
  return entries[0]?.id ?? null;
}

export interface QuestionnaireSelectionState {
  readonly selectedId: string | null;
  // The pending id last observed by this view; a new pending id claims selection.
  readonly pendingId: string | null;
}

export function updateQuestionnaireSelection(
  entries: readonly QuestionnaireEntry[],
  previous: QuestionnaireSelectionState,
): QuestionnaireSelectionState {
  const pending = entries.find((entry) => entry.kind === 'pending');
  const pendingId = pending?.id ?? null;
  if (pending !== undefined && pending.id !== previous.pendingId) {
    return { selectedId: pending.id, pendingId };
  }
  return {
    selectedId: resolveQuestionnaireSelection(entries, previous.selectedId),
    pendingId,
  };
}

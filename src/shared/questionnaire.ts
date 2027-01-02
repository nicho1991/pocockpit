import { isRecord } from './record';

export const QUESTIONNAIRE_MIN_QUESTIONS = 2;
export const QUESTIONNAIRE_MAX_QUESTIONS = 20;
export const QUESTIONNAIRE_PROMPT_MAX_LENGTH = 4000;
export const QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH = 2000;
export const QUESTIONNAIRE_CONTEXT_MAX_LENGTH = 500;
export const QUESTIONNAIRE_ANSWER_MAX_LENGTH = 20000;
export const QUESTIONNAIRE_REMARKS_MAX_LENGTH = 20000;
export const QUESTIONNAIRES_STATE_VERSION = 1;

const QUESTIONNAIRE_STATUSES = ['Pending', 'Answered', 'Stale', 'Dismissed'] as const;

export type QuestionnaireStatus = (typeof QUESTIONNAIRE_STATUSES)[number];

export interface QuestionnaireQuestionInput {
  readonly prompt: string;
  readonly recommendation?: string;
}

export interface QuestionnaireInput {
  readonly context?: string;
  readonly questions: readonly QuestionnaireQuestionInput[];
}

export interface QuestionnaireQuestion {
  readonly prompt: string;
  readonly recommendation?: string;
  readonly answer?: string;
}

export interface QuestionnaireRecord {
  readonly id: string;
  readonly status: QuestionnaireStatus;
  readonly context?: string;
  readonly questions: readonly QuestionnaireQuestion[];
  readonly remarks?: string;
  readonly createdAt: string;
  readonly resolvedAt?: string;
}

export interface PendingQuestionnaireQuestion {
  readonly prompt: string;
  readonly recommendation?: string;
}

export interface PendingQuestionnaire {
  readonly id: string;
  readonly context?: string;
  readonly questions: readonly PendingQuestionnaireQuestion[];
  readonly createdAt: string;
}

export interface QuestionnairesState {
  readonly version: typeof QUESTIONNAIRES_STATE_VERSION;
  readonly sessions: Readonly<Record<string, readonly QuestionnaireRecord[]>>;
}

export interface QuestionnaireDraft {
  readonly answers: readonly string[];
  readonly remarks: string;
}

export interface QuestionnaireResolution {
  readonly outcome: 'Answered' | 'Dismissed';
  readonly answers?: readonly string[];
  readonly remarks?: string;
}

export interface QuestionnaireToolQuestionDetails {
  readonly prompt: string;
  readonly recommendation?: string;
  readonly answer?: string;
}

export interface QuestionnaireToolDetails {
  readonly id: string;
  readonly status: QuestionnaireStatus;
  readonly context?: string;
  readonly questions: readonly QuestionnaireToolQuestionDetails[];
  readonly remarks?: string;
}

export type ValidateQuestionnaireParamsResult =
  | { readonly ok: true; readonly value: QuestionnaireInput }
  | { readonly ok: false; readonly error: string };

export function validateQuestionnaireParams(raw: unknown): ValidateQuestionnaireParamsResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Questionnaire details must be an object.' };
  }

  let context: string | undefined;
  const rawContext = raw['context'];
  if (rawContext !== undefined) {
    if (typeof rawContext !== 'string' || rawContext.trim().length === 0) {
      return {
        ok: false,
        error: 'Questionnaire context must be a non-empty string when provided.',
      };
    }
    const trimmed = rawContext.trim();
    if (trimmed.length > QUESTIONNAIRE_CONTEXT_MAX_LENGTH) {
      return {
        ok: false,
        error: `Questionnaire context must be at most ${String(QUESTIONNAIRE_CONTEXT_MAX_LENGTH)} characters.`,
      };
    }
    context = trimmed;
  }

  const rawQuestions = raw['questions'];
  if (!Array.isArray(rawQuestions)) {
    return { ok: false, error: 'Questionnaire questions must be an array.' };
  }
  if (rawQuestions.length < QUESTIONNAIRE_MIN_QUESTIONS) {
    return {
      ok: false,
      error: 'A Questionnaire needs at least two Questions; ask a single question in chat instead.',
    };
  }
  if (rawQuestions.length > QUESTIONNAIRE_MAX_QUESTIONS) {
    return {
      ok: false,
      error: `A Questionnaire can have at most ${String(QUESTIONNAIRE_MAX_QUESTIONS)} Questions.`,
    };
  }

  const questions: QuestionnaireQuestionInput[] = [];
  for (let index = 0; index < rawQuestions.length; index += 1) {
    const entry: unknown = rawQuestions[index];
    const position = String(index + 1);
    if (!isRecord(entry)) {
      return { ok: false, error: `Question ${position} must be an object.` };
    }
    const rawPrompt = entry['prompt'];
    if (typeof rawPrompt !== 'string' || rawPrompt.trim().length === 0) {
      return {
        ok: false,
        error: `Question ${position} prompt must be a non-empty string.`,
      };
    }
    const prompt = rawPrompt.trim();
    if (prompt.length > QUESTIONNAIRE_PROMPT_MAX_LENGTH) {
      return {
        ok: false,
        error: `Question ${position} prompt must be at most ${String(QUESTIONNAIRE_PROMPT_MAX_LENGTH)} characters.`,
      };
    }

    let recommendation: string | undefined;
    const rawRecommendation = entry['recommendation'];
    if (rawRecommendation !== undefined) {
      if (typeof rawRecommendation !== 'string' || rawRecommendation.trim().length === 0) {
        return {
          ok: false,
          error: `Question ${position} recommendation must be a non-empty string when provided.`,
        };
      }
      const trimmed = rawRecommendation.trim();
      if (trimmed.length > QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH) {
        return {
          ok: false,
          error: `Question ${position} recommendation must be at most ${String(QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH)} characters.`,
        };
      }
      recommendation = trimmed;
    }

    questions.push({ prompt, ...(recommendation !== undefined ? { recommendation } : {}) });
  }

  return {
    ok: true,
    value: { ...(context !== undefined ? { context } : {}), questions },
  };
}

export function isQuestionnaireStatus(value: unknown): value is QuestionnaireStatus {
  return QUESTIONNAIRE_STATUSES.some((status) => status === value);
}

function optionalTrimmedText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonEmptyText(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return undefined;
  }
  return value;
}

function parseQuestion(value: unknown): QuestionnaireQuestion | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawPrompt = value['prompt'];
  if (typeof rawPrompt !== 'string') {
    return null;
  }
  const prompt = rawPrompt.trim();
  if (prompt.length === 0) {
    return null;
  }
  const recommendation = optionalTrimmedText(value['recommendation']);
  const rawAnswer = value['answer'];
  const answer = typeof rawAnswer === 'string' ? rawAnswer.trim() : undefined;
  return {
    prompt,
    ...(recommendation !== undefined ? { recommendation } : {}),
    ...(answer !== undefined ? { answer } : {}),
  };
}

function parsePendingQuestion(value: unknown): PendingQuestionnaireQuestion | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawPrompt = value['prompt'];
  if (typeof rawPrompt !== 'string') {
    return null;
  }
  const prompt = rawPrompt.trim();
  if (prompt.length === 0) {
    return null;
  }
  const rawRecommendation = value['recommendation'];
  let recommendation: string | undefined;
  if (rawRecommendation !== undefined) {
    if (typeof rawRecommendation !== 'string') {
      return null;
    }
    const trimmed = rawRecommendation.trim();
    if (trimmed.length === 0) {
      return null;
    }
    recommendation = trimmed;
  }
  return { prompt, ...(recommendation !== undefined ? { recommendation } : {}) };
}

export function parsePendingQuestionnaire(value: unknown): PendingQuestionnaire | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  if (id === undefined) {
    return null;
  }
  const createdAt = nonEmptyText(value['createdAt']);
  if (createdAt === undefined) {
    return null;
  }
  let context: string | undefined;
  const rawContext = value['context'];
  if (rawContext !== undefined) {
    if (typeof rawContext !== 'string') {
      return null;
    }
    const trimmed = rawContext.trim();
    if (trimmed.length === 0) {
      return null;
    }
    context = trimmed;
  }
  const rawQuestions = value['questions'];
  if (
    !Array.isArray(rawQuestions) ||
    rawQuestions.length < QUESTIONNAIRE_MIN_QUESTIONS ||
    rawQuestions.length > QUESTIONNAIRE_MAX_QUESTIONS
  ) {
    return null;
  }
  const questions: PendingQuestionnaireQuestion[] = [];
  for (const entry of rawQuestions) {
    const question = parsePendingQuestion(entry);
    if (question === null) {
      return null;
    }
    questions.push(question);
  }
  return {
    id,
    ...(context !== undefined ? { context } : {}),
    questions,
    createdAt,
  };
}

export function parseQuestionnaireRecord(value: unknown): QuestionnaireRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  if (id === undefined) {
    return null;
  }
  const status = value['status'];
  if (!isQuestionnaireStatus(status)) {
    return null;
  }
  const createdAt = nonEmptyText(value['createdAt']);
  if (createdAt === undefined) {
    return null;
  }
  const rawQuestions = value['questions'];
  if (
    !Array.isArray(rawQuestions) ||
    rawQuestions.length < QUESTIONNAIRE_MIN_QUESTIONS ||
    rawQuestions.length > QUESTIONNAIRE_MAX_QUESTIONS
  ) {
    return null;
  }
  const questions: QuestionnaireQuestion[] = [];
  for (const entry of rawQuestions) {
    const question = parseQuestion(entry);
    if (question === null) {
      return null;
    }
    questions.push(question);
  }

  const context = optionalTrimmedText(value['context']);
  const remarks = optionalTrimmedText(value['remarks']);
  const resolvedAt = nonEmptyText(value['resolvedAt']);
  return {
    id,
    status,
    ...(context !== undefined ? { context } : {}),
    questions,
    ...(remarks !== undefined ? { remarks } : {}),
    createdAt,
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
  };
}

function stalePersistedRecord(record: QuestionnaireRecord): QuestionnaireRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  return { ...record, status: 'Stale', resolvedAt: record.resolvedAt ?? record.createdAt };
}

export function parseQuestionnairesState(value: unknown): QuestionnairesState | null {
  if (!isRecord(value) || value['version'] !== QUESTIONNAIRES_STATE_VERSION) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, QuestionnaireRecord[]> = {};
  for (const [sessionId, rawRecords] of Object.entries(rawSessions)) {
    if (sessionId.length === 0 || !Array.isArray(rawRecords)) {
      continue;
    }
    const records: QuestionnaireRecord[] = [];
    const seen = new Set<string>();
    for (const entry of rawRecords) {
      const record = parseQuestionnaireRecord(entry);
      if (record === null || seen.has(record.id)) {
        continue;
      }
      seen.add(record.id);
      records.push(stalePersistedRecord(record));
    }
    if (records.length > 0) {
      sessions[sessionId] = records;
    }
  }
  return { version: QUESTIONNAIRES_STATE_VERSION, sessions };
}

function plainQuestion(question: QuestionnaireQuestion): QuestionnaireQuestion {
  return {
    prompt: question.prompt,
    ...(question.recommendation !== undefined ? { recommendation: question.recommendation } : {}),
    ...(question.answer !== undefined ? { answer: question.answer } : {}),
  };
}

function plainRecord(record: QuestionnaireRecord): QuestionnaireRecord {
  return {
    id: record.id,
    status: record.status,
    ...(record.context !== undefined ? { context: record.context } : {}),
    questions: record.questions.map(plainQuestion),
    ...(record.remarks !== undefined ? { remarks: record.remarks } : {}),
    createdAt: record.createdAt,
    ...(record.resolvedAt !== undefined ? { resolvedAt: record.resolvedAt } : {}),
  };
}

export function serializeQuestionnairesState(state: QuestionnairesState): QuestionnairesState {
  const sessions: Record<string, QuestionnaireRecord[]> = {};
  for (const [sessionId, records] of Object.entries(state.sessions)) {
    sessions[sessionId] = records.map(plainRecord);
  }
  return { version: QUESTIONNAIRES_STATE_VERSION, sessions };
}

export function resolveQuestionnaireRecord(
  record: QuestionnaireRecord,
  resolution: QuestionnaireResolution,
  now: string,
): QuestionnaireRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  const questions: QuestionnaireQuestion[] =
    resolution.outcome === 'Answered'
      ? record.questions.map((question, index) => {
          const rawAnswer = resolution.answers?.[index];
          const answer = typeof rawAnswer === 'string' ? rawAnswer.trim() : '';
          return {
            prompt: question.prompt,
            ...(question.recommendation !== undefined
              ? { recommendation: question.recommendation }
              : {}),
            answer,
          };
        })
      : record.questions.map((question) => ({
          prompt: question.prompt,
          ...(question.recommendation !== undefined
            ? { recommendation: question.recommendation }
            : {}),
        }));
  const remarks = resolution.outcome === 'Answered' ? (resolution.remarks ?? '').trim() : '';
  return {
    id: record.id,
    status: resolution.outcome,
    ...(record.context !== undefined ? { context: record.context } : {}),
    questions,
    ...(remarks.length > 0 ? { remarks } : {}),
    createdAt: record.createdAt,
    resolvedAt: now,
  };
}

export function staleQuestionnaireRecord(
  record: QuestionnaireRecord,
  now: string,
): QuestionnaireRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  return { ...record, status: 'Stale', resolvedAt: now };
}

export function toPendingQuestionnaire(record: QuestionnaireRecord): PendingQuestionnaire | null {
  if (record.status !== 'Pending') {
    return null;
  }
  return {
    id: record.id,
    ...(record.context !== undefined ? { context: record.context } : {}),
    questions: record.questions.map((question) => ({
      prompt: question.prompt,
      ...(question.recommendation !== undefined ? { recommendation: question.recommendation } : {}),
    })),
    createdAt: record.createdAt,
  };
}

export function questionnaireResultText(record: QuestionnaireRecord): string {
  if (record.status === 'Dismissed') {
    return 'Questionnaire dismissed: the human dismissed it without answering.';
  }
  if (record.status === 'Stale') {
    return 'Questionnaire stale: the Session ended while it was pending and no answers were received.';
  }
  if (record.status === 'Pending') {
    return 'Questionnaire pending: no answers have been received yet.';
  }

  const lines: string[] = ['Questionnaire answered.'];
  const context = record.context?.trim();
  if (context !== undefined && context.length > 0) {
    lines.push('', `Context: ${context}`);
  }
  record.questions.forEach((question, index) => {
    lines.push('', `Question ${String(index + 1)}: ${question.prompt}`);
    const recommendation = question.recommendation?.trim();
    if (recommendation !== undefined && recommendation.length > 0) {
      lines.push(`Recommendation: ${recommendation}`);
    }
    const answer = typeof question.answer === 'string' ? question.answer.trim() : '';
    lines.push(`Answer: ${answer.length > 0 ? answer : 'Left blank'}`);
  });
  const remarks = record.remarks?.trim();
  if (remarks !== undefined && remarks.length > 0) {
    lines.push('', `Remarks: ${remarks}`);
  }
  return lines.join('\n');
}

export function questionnaireToolDetails(record: QuestionnaireRecord): QuestionnaireToolDetails {
  return {
    id: record.id,
    status: record.status,
    ...(record.context !== undefined ? { context: record.context } : {}),
    questions: record.questions.map((question) => ({
      prompt: question.prompt,
      ...(question.recommendation !== undefined ? { recommendation: question.recommendation } : {}),
      ...(question.answer !== undefined ? { answer: question.answer } : {}),
    })),
    ...(record.remarks !== undefined ? { remarks: record.remarks } : {}),
  };
}

export function questionnairePendingTranscriptRow(count: number): string {
  return `[questionnaire] 1 pending · ${String(count)} questions · terminal input paused`;
}

export function questionnaireAnswerCount(record: QuestionnaireRecord): number {
  return record.questions.filter((question) => {
    const answer = question.answer;
    return typeof answer === 'string' && answer.trim().length > 0;
  }).length;
}

export function questionnaireSubmittedTranscriptRow(record: QuestionnaireRecord): string {
  const total = record.questions.length;
  const answered = questionnaireAnswerCount(record);
  if (answered === total) {
    return `[questionnaire] ${String(answered)} answers submitted · continuing`;
  }
  return `[questionnaire] ${String(answered)} of ${String(total)} answers answered · continuing`;
}

export function questionnaireDismissedTranscriptRow(): string {
  return '[questionnaire] dismissed · continuing';
}

export function questionnaireStaleTranscriptRow(): string {
  return '[questionnaire] superseded';
}

function recordTimestamp(record: QuestionnaireRecord): string {
  return record.status === 'Pending' ? record.createdAt : (record.resolvedAt ?? record.createdAt);
}

function compareTimestampDesc(a: string, b: string): number {
  const aTime = Date.parse(a);
  const bTime = Date.parse(b);
  const aValid = Number.isFinite(aTime);
  const bValid = Number.isFinite(bTime);
  if (aValid && bValid && aTime !== bTime) {
    return bTime - aTime;
  }
  if (aValid !== bValid) {
    return aValid ? -1 : 1;
  }
  if (!aValid && !bValid && a !== b) {
    return a < b ? 1 : -1;
  }
  return 0;
}

export function orderQuestionnaires(
  records: readonly QuestionnaireRecord[],
): QuestionnaireRecord[] {
  const indexed = records.map((record, index) => ({ record, index }));
  indexed.sort((a, b) => {
    const aPending = a.record.status === 'Pending';
    const bPending = b.record.status === 'Pending';
    if (aPending !== bPending) {
      return aPending ? -1 : 1;
    }
    const byTimestamp = compareTimestampDesc(recordTimestamp(a.record), recordTimestamp(b.record));
    if (byTimestamp !== 0) {
      return byTimestamp;
    }
    return a.index - b.index;
  });
  return indexed.map((entry) => entry.record);
}

export function pendingQuestionnaireOf(
  records: readonly QuestionnaireRecord[],
): QuestionnaireRecord | null {
  return records.find((record) => record.status === 'Pending') ?? null;
}

export function createQuestionnaireDraft(questionnaire: PendingQuestionnaire): QuestionnaireDraft {
  return { answers: questionnaire.questions.map(() => ''), remarks: '' };
}

export function setDraftAnswer(
  draft: QuestionnaireDraft,
  index: number,
  value: string,
): QuestionnaireDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.answers.length) {
    return draft;
  }
  const answers = [...draft.answers];
  answers[index] = value;
  return { ...draft, answers };
}

export function setDraftRemarks(draft: QuestionnaireDraft, value: string): QuestionnaireDraft {
  return { ...draft, remarks: value };
}

export function fillDraftRecommendation(
  draft: QuestionnaireDraft,
  questionnaire: PendingQuestionnaire,
  index: number,
): QuestionnaireDraft {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= questionnaire.questions.length ||
    index >= draft.answers.length
  ) {
    return draft;
  }
  const recommendation = questionnaire.questions[index]?.recommendation;
  if (recommendation === undefined) {
    return draft;
  }
  const trimmed = recommendation.trim();
  if (trimmed.length === 0) {
    return draft;
  }
  return setDraftAnswer(draft, index, trimmed);
}

export function draftSubmission(draft: QuestionnaireDraft): {
  readonly answers: readonly string[];
  readonly remarks: string;
} {
  return {
    answers: draft.answers.map((answer) => answer.trim()),
    remarks: draft.remarks.trim(),
  };
}

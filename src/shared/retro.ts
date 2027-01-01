import { isRecord } from './record';

export const RETRO_MAX_ITEMS = 20;
export const RETRO_TITLE_MAX_LENGTH = 200;
export const RETRO_FINDING_MAX_LENGTH = 4000;
export const RETRO_RECOMMENDATION_MAX_LENGTH = 2000;
export const RETRO_CONTEXT_MAX_LENGTH = 500;
export const RETRO_FIX_MAX_LENGTH = 4000;
export const RETRO_REMARKS_MAX_LENGTH = 2000;
export const RETRO_ADDITION_DESCRIPTION_MAX_LENGTH = 200;
export const RETRO_ADDITION_NOTE_MAX_LENGTH = 500;
export const RETROS_STATE_VERSION = 1;

export const RETRO_ADDITIONS_BLOCKING_HINT =
  'Use Submit & redo to send your additions to the agent first.';
export const RETRO_EMPTY_ACCEPTED_HINT = 'Accept at least one Retro Item to submit.';
export const RETRO_SUBMIT_UNAVAILABLE_ERROR = 'This Retro is no longer pending in this Session.';
export const RETRO_REDO_GUIDANCE =
  'Follow-up: raise a new Retro with the retro tool. Re-ask every Retro Item, carry the prior accepted fix on each item the human answered by setting acceptedFix on that item, keep skipped items blank, drop only items this redo makes obsolete, and re-present each Retro Addition as an ordinary Retro Item with finding and recommendation.';

const RETRO_STATUSES = ['Pending', 'Submitted', 'Redone', 'Dismissed', 'Stale'] as const;

export type RetroStatus = (typeof RETRO_STATUSES)[number];

export interface RetroItemInput {
  readonly title: string;
  readonly finding: string;
  readonly recommendation?: string;
  readonly acceptedFix?: string;
}

export interface RetroInput {
  readonly context?: string;
  readonly items: readonly RetroItemInput[];
}

export interface RetroAddition {
  readonly id: string;
  readonly description: string;
  readonly note?: string;
}

export interface RetroItem {
  readonly title: string;
  readonly finding: string;
  readonly recommendation?: string;
  readonly acceptedFix?: string;
}

export interface RetroHandoffRecord {
  readonly path: string;
  readonly document: string;
}

export interface RetroRecord {
  readonly id: string;
  readonly status: RetroStatus;
  readonly context?: string;
  readonly items: readonly RetroItem[];
  readonly additions?: readonly RetroAddition[];
  readonly remarks?: string;
  readonly followUpId?: string;
  readonly handoffPath?: string;
  readonly handoffDocument?: string;
  readonly createdAt: string;
  readonly resolvedAt?: string;
}

export interface PendingRetro {
  readonly id: string;
  readonly context?: string;
  readonly items: readonly RetroItemInput[];
  readonly createdAt: string;
}

export interface RetrosState {
  readonly version: typeof RETROS_STATE_VERSION;
  readonly sessions: Readonly<Record<string, readonly RetroRecord[]>>;
}

export interface RetroDraft {
  readonly fixes: readonly string[];
  readonly remarks: string;
  readonly additions: readonly RetroAddition[];
}

export interface RetroResolution {
  readonly outcome: 'Submitted' | 'Redone' | 'Dismissed';
  readonly fixes?: readonly string[];
  readonly remarks?: string;
  readonly additions?: readonly RetroAddition[];
  readonly handoff?: RetroHandoffRecord;
}

export interface RetroDraftCounts {
  readonly accepted: number;
  readonly skipped: number;
  readonly additions: number;
  readonly canSubmit: boolean;
  readonly counterHint: string;
  readonly blockedReason?: string;
}

export interface RetroToolItemDetails {
  readonly title: string;
  readonly finding: string;
  readonly recommendation?: string;
  readonly acceptedFix?: string;
}

export interface RetroToolDetails {
  readonly id: string;
  readonly status: RetroStatus;
  readonly context?: string;
  readonly items: readonly RetroToolItemDetails[];
  readonly additions?: readonly RetroAddition[];
  readonly remarks?: string;
}

export type ValidateRetroParamsResult =
  | { readonly ok: true; readonly value: RetroInput }
  | { readonly ok: false; readonly error: string };

export function validateRetroParams(raw: unknown): ValidateRetroParamsResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Retro details must be an object.' };
  }

  let context: string | undefined;
  const rawContext = raw['context'];
  if (rawContext !== undefined) {
    if (typeof rawContext !== 'string' || rawContext.trim().length === 0) {
      return { ok: false, error: 'Retro context must be a non-empty string when provided.' };
    }
    const trimmed = rawContext.trim();
    if (trimmed.length > RETRO_CONTEXT_MAX_LENGTH) {
      return {
        ok: false,
        error: `Retro context must be at most ${String(RETRO_CONTEXT_MAX_LENGTH)} characters.`,
      };
    }
    context = trimmed;
  }

  const rawItems = raw['items'];
  if (!Array.isArray(rawItems)) {
    return { ok: false, error: 'Retro Items must be an array.' };
  }
  if (rawItems.length === 0) {
    return { ok: false, error: 'A Retro needs at least one Retro Item.' };
  }
  if (rawItems.length > RETRO_MAX_ITEMS) {
    return {
      ok: false,
      error: `A Retro can have at most ${String(RETRO_MAX_ITEMS)} Retro Items.`,
    };
  }

  const items: RetroItemInput[] = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const entry: unknown = rawItems[index];
    const position = String(index + 1);
    if (!isRecord(entry)) {
      return { ok: false, error: `Retro Item ${position} must be an object.` };
    }
    const rawTitle = entry['title'];
    if (typeof rawTitle !== 'string' || rawTitle.trim().length === 0) {
      return { ok: false, error: `Retro Item ${position} title must be a non-empty string.` };
    }
    const title = rawTitle.trim();
    if (title.length > RETRO_TITLE_MAX_LENGTH) {
      return {
        ok: false,
        error: `Retro Item ${position} title must be at most ${String(RETRO_TITLE_MAX_LENGTH)} characters.`,
      };
    }
    const rawFinding = entry['finding'];
    if (typeof rawFinding !== 'string' || rawFinding.trim().length === 0) {
      return { ok: false, error: `Retro Item ${position} finding must be a non-empty string.` };
    }
    const finding = rawFinding.trim();
    if (finding.length > RETRO_FINDING_MAX_LENGTH) {
      return {
        ok: false,
        error: `Retro Item ${position} finding must be at most ${String(RETRO_FINDING_MAX_LENGTH)} characters.`,
      };
    }
    let recommendation: string | undefined;
    const rawRecommendation = entry['recommendation'];
    if (rawRecommendation !== undefined) {
      if (typeof rawRecommendation !== 'string' || rawRecommendation.trim().length === 0) {
        return {
          ok: false,
          error: `Retro Item ${position} recommendation must be a non-empty string when provided.`,
        };
      }
      const trimmed = rawRecommendation.trim();
      if (trimmed.length > RETRO_RECOMMENDATION_MAX_LENGTH) {
        return {
          ok: false,
          error: `Retro Item ${position} recommendation must be at most ${String(RETRO_RECOMMENDATION_MAX_LENGTH)} characters.`,
        };
      }
      recommendation = trimmed;
    }
    let acceptedFix: string | undefined;
    const rawAcceptedFix = entry['acceptedFix'];
    if (rawAcceptedFix !== undefined) {
      if (typeof rawAcceptedFix !== 'string' || rawAcceptedFix.trim().length === 0) {
        return {
          ok: false,
          error: `Retro Item ${position} acceptedFix must be a non-empty string when provided.`,
        };
      }
      const trimmedFix = rawAcceptedFix.trim();
      if (trimmedFix.length > RETRO_FIX_MAX_LENGTH) {
        return {
          ok: false,
          error: `Retro Item ${position} acceptedFix must be at most ${String(RETRO_FIX_MAX_LENGTH)} characters.`,
        };
      }
      acceptedFix = trimmedFix;
    }
    items.push({
      title,
      finding,
      ...(recommendation !== undefined ? { recommendation } : {}),
      ...(acceptedFix !== undefined ? { acceptedFix } : {}),
    });
  }

  return { ok: true, value: { ...(context !== undefined ? { context } : {}), items } };
}

export function isRetroStatus(value: unknown): value is RetroStatus {
  return RETRO_STATUSES.some((status) => status === value);
}

export function isRetroItemAccepted(fix: string | undefined): boolean {
  return typeof fix === 'string' && fix.trim().length > 0;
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

function boundedTrimmedText(value: unknown, maxLength: number): string | undefined {
  const trimmed = optionalTrimmedText(value);
  return trimmed !== undefined && trimmed.length <= maxLength ? trimmed : undefined;
}

function parseRetroItem(value: unknown): RetroItem | null {
  if (!isRecord(value)) {
    return null;
  }
  const title = optionalTrimmedText(value['title']);
  const finding = optionalTrimmedText(value['finding']);
  if (title === undefined || finding === undefined) {
    return null;
  }
  const recommendation = optionalTrimmedText(value['recommendation']);
  const acceptedFix = boundedTrimmedText(value['acceptedFix'], RETRO_FIX_MAX_LENGTH);
  return {
    title,
    finding,
    ...(recommendation !== undefined ? { recommendation } : {}),
    ...(acceptedFix !== undefined ? { acceptedFix } : {}),
  };
}

function parsePendingRetroItem(value: unknown): RetroItemInput | null {
  if (!isRecord(value)) {
    return null;
  }
  const title = optionalTrimmedText(value['title']);
  const finding = optionalTrimmedText(value['finding']);
  if (title === undefined || finding === undefined) {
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
  const acceptedFix = optionalTrimmedText(value['acceptedFix']);
  if (acceptedFix !== undefined && acceptedFix.length > RETRO_FIX_MAX_LENGTH) {
    return null;
  }
  return {
    title,
    finding,
    ...(recommendation !== undefined ? { recommendation } : {}),
    ...(acceptedFix !== undefined ? { acceptedFix } : {}),
  };
}

export function parseRetroAddition(value: unknown): RetroAddition | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  if (id === undefined) {
    return null;
  }
  const description = value['description'];
  if (
    typeof description !== 'string' ||
    description.length > RETRO_ADDITION_DESCRIPTION_MAX_LENGTH
  ) {
    return null;
  }
  const note = optionalTrimmedText(value['note']);
  if (note !== undefined && note.length > RETRO_ADDITION_NOTE_MAX_LENGTH) {
    return null;
  }
  return { id, description, ...(note !== undefined ? { note } : {}) };
}

interface ParsedAdditions {
  readonly ok: boolean;
  readonly additions?: readonly RetroAddition[];
}

function parseRetroAdditions(value: unknown): ParsedAdditions {
  if (value === undefined) {
    return { ok: true };
  }
  if (!Array.isArray(value)) {
    return { ok: false };
  }
  const additions: RetroAddition[] = [];
  for (const entry of value) {
    const addition = parseRetroAddition(entry);
    if (addition === null) {
      return { ok: false };
    }
    additions.push(addition);
  }
  return { ok: true, additions };
}

export function parsePendingRetro(value: unknown): PendingRetro | null {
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
  const rawItems = value['items'];
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > RETRO_MAX_ITEMS) {
    return null;
  }
  const items: RetroItemInput[] = [];
  for (const entry of rawItems) {
    const item = parsePendingRetroItem(entry);
    if (item === null) {
      return null;
    }
    items.push(item);
  }
  return {
    id,
    ...(context !== undefined ? { context } : {}),
    items,
    createdAt,
  };
}

function parseRetroHandoff(value: Record<string, unknown>): RetroHandoffRecord | null {
  const path = nonEmptyText(value['handoffPath']);
  const document = nonEmptyText(value['handoffDocument']);
  if (path === undefined || document === undefined) {
    return null;
  }
  return { path, document };
}

export function parseRetroRecord(value: unknown): RetroRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyText(value['id']);
  if (id === undefined) {
    return null;
  }
  const status = value['status'];
  if (!isRetroStatus(status)) {
    return null;
  }
  const createdAt = nonEmptyText(value['createdAt']);
  if (createdAt === undefined) {
    return null;
  }
  const rawItems = value['items'];
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > RETRO_MAX_ITEMS) {
    return null;
  }
  const items: RetroItem[] = [];
  for (const entry of rawItems) {
    const item = parseRetroItem(entry);
    if (item === null) {
      return null;
    }
    items.push(item);
  }
  const parsedAdditions = parseRetroAdditions(value['additions']);
  if (!parsedAdditions.ok) {
    return null;
  }
  const context = optionalTrimmedText(value['context']);
  const remarks = boundedTrimmedText(value['remarks'], RETRO_REMARKS_MAX_LENGTH);
  const followUpId = nonEmptyText(value['followUpId']);
  const handoff = parseRetroHandoff(value);
  const resolvedAt = nonEmptyText(value['resolvedAt']);
  return {
    id,
    status,
    ...(context !== undefined ? { context } : {}),
    items,
    ...(parsedAdditions.additions !== undefined && parsedAdditions.additions.length > 0
      ? { additions: parsedAdditions.additions }
      : {}),
    ...(remarks !== undefined ? { remarks } : {}),
    ...(followUpId !== undefined ? { followUpId } : {}),
    ...(handoff !== null ? { handoffPath: handoff.path, handoffDocument: handoff.document } : {}),
    createdAt,
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
  };
}

function stalePersistedRecord(record: RetroRecord): RetroRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  return { ...record, status: 'Stale', resolvedAt: record.resolvedAt ?? record.createdAt };
}

export function parseRetrosState(value: unknown): RetrosState | null {
  if (!isRecord(value) || value['version'] !== RETROS_STATE_VERSION) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, RetroRecord[]> = {};
  for (const [sessionId, rawRecords] of Object.entries(rawSessions)) {
    if (sessionId.length === 0 || !Array.isArray(rawRecords)) {
      continue;
    }
    const records: RetroRecord[] = [];
    const seen = new Set<string>();
    for (const entry of rawRecords) {
      const record = parseRetroRecord(entry);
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
  return { version: RETROS_STATE_VERSION, sessions };
}

function plainItem(item: RetroItem): RetroItem {
  return {
    title: item.title,
    finding: item.finding,
    ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
    ...(item.acceptedFix !== undefined ? { acceptedFix: item.acceptedFix } : {}),
  };
}

function plainAddition(addition: RetroAddition): RetroAddition {
  return {
    id: addition.id,
    description: addition.description,
    ...(addition.note !== undefined ? { note: addition.note } : {}),
  };
}

function plainRecord(record: RetroRecord): RetroRecord {
  return {
    id: record.id,
    status: record.status,
    ...(record.context !== undefined ? { context: record.context } : {}),
    items: record.items.map(plainItem),
    ...(record.additions !== undefined && record.additions.length > 0
      ? { additions: record.additions.map(plainAddition) }
      : {}),
    ...(record.remarks !== undefined ? { remarks: record.remarks } : {}),
    ...(record.followUpId !== undefined ? { followUpId: record.followUpId } : {}),
    ...(record.handoffPath !== undefined ? { handoffPath: record.handoffPath } : {}),
    ...(record.handoffDocument !== undefined ? { handoffDocument: record.handoffDocument } : {}),
    createdAt: record.createdAt,
    ...(record.resolvedAt !== undefined ? { resolvedAt: record.resolvedAt } : {}),
  };
}

export function serializeRetrosState(state: RetrosState): RetrosState {
  const sessions: Record<string, RetroRecord[]> = {};
  for (const [sessionId, records] of Object.entries(state.sessions)) {
    sessions[sessionId] = records.map(plainRecord);
  }
  return { version: RETROS_STATE_VERSION, sessions };
}

export function resolveRetroRecord(
  record: RetroRecord,
  resolution: RetroResolution,
  now: string,
): RetroRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  if (resolution.outcome === 'Dismissed') {
    const items = record.items.map((item) => ({
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
    }));
    return {
      id: record.id,
      status: 'Dismissed',
      ...(record.context !== undefined ? { context: record.context } : {}),
      items,
      createdAt: record.createdAt,
      resolvedAt: now,
    };
  }
  const items = record.items.map((item, index) => {
    const rawFix = resolution.fixes?.[index];
    const acceptedFix = typeof rawFix === 'string' ? rawFix.trim() : '';
    return {
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
      ...(acceptedFix.length > 0 ? { acceptedFix } : {}),
    };
  });
  const remarks = (resolution.remarks ?? '').trim();
  const additions =
    resolution.outcome === 'Redone' ? normalizeRetroAdditions(resolution.additions ?? []) : [];
  const handoff = resolution.outcome === 'Submitted' ? resolution.handoff : undefined;
  return {
    id: record.id,
    status: resolution.outcome,
    ...(record.context !== undefined ? { context: record.context } : {}),
    items,
    ...(additions.length > 0 ? { additions } : {}),
    ...(remarks.length > 0 ? { remarks } : {}),
    ...(handoff !== undefined
      ? { handoffPath: handoff.path, handoffDocument: handoff.document }
      : {}),
    createdAt: record.createdAt,
    resolvedAt: now,
  };
}

export function normalizeRetroAdditions(additions: readonly RetroAddition[]): RetroAddition[] {
  const normalized: RetroAddition[] = [];
  for (const addition of additions) {
    const description = addition.description.trim();
    if (description.length === 0) {
      continue;
    }
    const note = addition.note?.trim() ?? '';
    normalized.push({
      id: addition.id,
      description,
      ...(note.length > 0 ? { note } : {}),
    });
  }
  return normalized;
}

export function linkRedoneFollowUp(
  records: readonly RetroRecord[],
  pendingId: string,
): RetroRecord[] {
  const awaiting = records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.status === 'Redone' && record.followUpId === undefined)
    .sort((a, b) => {
      const byTimestamp = compareTimestampDesc(
        recordTimestamp(a.record),
        recordTimestamp(b.record),
      );
      return byTimestamp !== 0 ? byTimestamp : a.index - b.index;
    });
  const target = awaiting[0];
  if (target === undefined) {
    return [...records];
  }
  return records.map((record, index) =>
    index === target.index ? { ...record, followUpId: pendingId } : record,
  );
}

export function staleRetroRecord(record: RetroRecord, now: string): RetroRecord {
  if (record.status !== 'Pending') {
    return record;
  }
  return { ...record, status: 'Stale', resolvedAt: now };
}

export function toPendingRetro(record: RetroRecord): PendingRetro | null {
  if (record.status !== 'Pending') {
    return null;
  }
  return {
    id: record.id,
    ...(record.context !== undefined ? { context: record.context } : {}),
    items: record.items.map((item) => ({
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
      ...(item.acceptedFix !== undefined ? { acceptedFix: item.acceptedFix } : {}),
    })),
    createdAt: record.createdAt,
  };
}

export function retroResultText(record: RetroRecord): string {
  if (record.status === 'Dismissed') {
    return 'Retro dismissed: the human skipped it without submitting any fixes.';
  }
  if (record.status === 'Stale') {
    return 'Retro stale: the Session ended while it was pending and it was superseded.';
  }
  if (record.status === 'Pending') {
    return 'Retro pending: the human has not resolved it yet.';
  }
  const lines: string[] = [
    record.status === 'Submitted' ? 'Retro submitted.' : 'Retro sent back for redo.',
  ];
  const context = record.context?.trim();
  if (context !== undefined && context.length > 0) {
    lines.push('', `Context: ${context}`);
  }
  record.items.forEach((item, index) => {
    lines.push('', `Retro Item ${String(index + 1)}: ${item.title}`);
    lines.push(`Finding: ${item.finding}`);
    if (item.recommendation !== undefined) {
      lines.push(`Recommendation: ${item.recommendation}`);
    }
    const fix = item.acceptedFix?.trim() ?? '';
    lines.push(`Accepted fix: ${fix.length > 0 ? fix : 'Skipped'}`);
  });
  const additions = record.status === 'Redone' ? (record.additions ?? []) : [];
  if (additions.length > 0) {
    lines.push('', 'Retro Additions:');
    for (const addition of additions) {
      lines.push(`- ${addition.description}`);
      const note = addition.note?.trim() ?? '';
      if (note.length > 0) {
        lines.push(`  Note: ${note}`);
      }
    }
  }
  const remarks = record.remarks?.trim();
  if (remarks !== undefined && remarks.length > 0) {
    lines.push('', `Remarks: ${remarks}`);
  }
  if (record.status === 'Redone') {
    lines.push('', RETRO_REDO_GUIDANCE);
  }
  return lines.join('\n');
}

export function retroToolDetails(record: RetroRecord): RetroToolDetails {
  return {
    id: record.id,
    status: record.status,
    ...(record.context !== undefined ? { context: record.context } : {}),
    items: record.items.map((item) => ({
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
      ...(item.acceptedFix !== undefined ? { acceptedFix: item.acceptedFix } : {}),
    })),
    ...(record.additions !== undefined && record.additions.length > 0
      ? { additions: record.additions.map(plainAddition) }
      : {}),
    ...(record.remarks !== undefined ? { remarks: record.remarks } : {}),
  };
}

export function retroPendingTranscriptRow(count: number): string {
  return `[retro] 1 pending · ${String(count)} ${count === 1 ? 'item' : 'items'} · awaiting your review`;
}

export function retroAcceptedCount(record: RetroRecord): number {
  return record.items.filter((item) => isRetroItemAccepted(item.acceptedFix)).length;
}

export function retroSubmittedTranscriptRow(record: RetroRecord): string {
  const total = record.items.length;
  const accepted = retroAcceptedCount(record);
  if (accepted === total) {
    return `[retro] ${String(accepted)} items submitted · continuing`;
  }
  return `[retro] ${String(accepted)} of ${String(total)} items accepted · continuing`;
}

export function retroRedoneTranscriptRow(record: RetroRecord): string {
  const total = record.items.length;
  const accepted = retroAcceptedCount(record);
  return `[retro] sent back for redo · ${String(accepted)} of ${String(total)} items accepted`;
}

export function retroDismissedTranscriptRow(): string {
  return '[retro] dismissed · continuing';
}

export function retroStaleTranscriptRow(): string {
  return '[retro] superseded';
}

function recordTimestamp(record: RetroRecord): string {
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

export function orderRetros(records: readonly RetroRecord[]): RetroRecord[] {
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

export function pendingRetroOf(records: readonly RetroRecord[]): RetroRecord | null {
  return records.find((record) => record.status === 'Pending') ?? null;
}

export function createRetroDraft(retro: PendingRetro): RetroDraft {
  return {
    fixes: retro.items.map((item) => item.acceptedFix ?? ''),
    remarks: '',
    additions: [],
  };
}

export function addRetroDraftAddition(draft: RetroDraft, id: string): RetroDraft {
  if (id.trim().length === 0 || draft.additions.some((addition) => addition.id === id)) {
    return draft;
  }
  return { ...draft, additions: [...draft.additions, { id, description: '' }] };
}

function updateRetroDraftAddition(
  draft: RetroDraft,
  id: string,
  update: (addition: RetroAddition) => RetroAddition,
): RetroDraft {
  const index = draft.additions.findIndex((addition) => addition.id === id);
  if (index === -1 || draft.additions[index] === undefined) {
    return draft;
  }
  const additions = draft.additions.map((addition, position) =>
    position === index ? update(addition) : addition,
  );
  return { ...draft, additions };
}

export function setRetroDraftAdditionDescription(
  draft: RetroDraft,
  id: string,
  value: string,
): RetroDraft {
  return updateRetroDraftAddition(draft, id, (addition) => ({
    id: addition.id,
    description: value,
    ...(addition.note !== undefined ? { note: addition.note } : {}),
  }));
}

export function setRetroDraftAdditionNote(
  draft: RetroDraft,
  id: string,
  value: string,
): RetroDraft {
  return updateRetroDraftAddition(draft, id, (addition) => ({
    id: addition.id,
    description: addition.description,
    ...(value.length > 0 ? { note: value } : {}),
  }));
}

export function removeRetroDraftAddition(draft: RetroDraft, id: string): RetroDraft {
  if (!draft.additions.some((addition) => addition.id === id)) {
    return draft;
  }
  return { ...draft, additions: draft.additions.filter((addition) => addition.id !== id) };
}

export function retroSubmitBlockedReason(
  fixes: readonly string[],
  additions: readonly RetroAddition[],
): string | undefined {
  if (additions.length > 0) {
    return RETRO_ADDITIONS_BLOCKING_HINT;
  }
  const accepted = fixes.some((fix) => isRetroItemAccepted(fix));
  return accepted ? undefined : RETRO_EMPTY_ACCEPTED_HINT;
}

export function retroDraftCounts(retro: PendingRetro, draft: RetroDraft): RetroDraftCounts {
  let accepted = 0;
  for (let index = 0; index < retro.items.length; index += 1) {
    if (isRetroItemAccepted(draft.fixes[index])) {
      accepted += 1;
    }
  }
  const skipped = retro.items.length - accepted;
  const additions = draft.additions.length;
  const blockedReason =
    additions > 0
      ? RETRO_ADDITIONS_BLOCKING_HINT
      : accepted === 0
        ? RETRO_EMPTY_ACCEPTED_HINT
        : undefined;
  return {
    accepted,
    skipped,
    additions,
    canSubmit: blockedReason === undefined,
    counterHint: `${String(accepted)} accepted · ${String(skipped)} skipped — Submit writes the Retro Handoff.`,
    ...(blockedReason !== undefined ? { blockedReason } : {}),
  };
}

export function setRetroDraftFix(draft: RetroDraft, index: number, value: string): RetroDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.fixes.length) {
    return draft;
  }
  const fixes = [...draft.fixes];
  fixes[index] = value;
  return { ...draft, fixes };
}

export function setRetroDraftRemarks(draft: RetroDraft, value: string): RetroDraft {
  return { ...draft, remarks: value };
}

export function fillRetroDraftRecommendation(
  draft: RetroDraft,
  retro: PendingRetro,
  index: number,
): RetroDraft {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= retro.items.length ||
    index >= draft.fixes.length
  ) {
    return draft;
  }
  const recommendation = retro.items[index]?.recommendation;
  if (recommendation === undefined) {
    return draft;
  }
  const trimmed = recommendation.trim();
  if (trimmed.length === 0) {
    return draft;
  }
  return setRetroDraftFix(draft, index, trimmed);
}

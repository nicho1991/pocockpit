import { orderRetros, retroAcceptedCount } from '../shared/retro';
import type { PendingRetro, RetroRecord, RetroStatus } from '../shared/retro';
import { formatQuestionnaireTimestamp } from './questionnaire-model';

export const RETRO_COPY = {
  railTitle: 'Retros',
  pendingHeader: 'Pending Retro',
  recommendationLabel: 'Recommendation',
  useRecommendation: 'Use recommendation',
  accepted: 'Accepted',
  skipped: 'Skipped',
  fixLabel: 'Accepted fix — leave blank to skip',
  fixPlaceholder: 'Write the fix to accept this Retro Item, or leave blank to skip…',
  remarksLabel: 'Remarks',
  remarksPlaceholder: 'Anything else about this Retro (optional)…',
  dismiss: 'Dismiss',
  readOnlyPrefix: 'Read-only record · ',
  noRecommendation: 'No recommendation given.',
  staleNote: 'Superseded — the Session ended while this Retro was pending.',
  dismissedNote: 'Dismissed — you skipped it without submitting.',
} as const;

export interface RetroEntry {
  readonly id: string;
  readonly kind: 'pending' | 'history';
  readonly status: RetroStatus;
  readonly timestamp: string;
  readonly snippet: string;
  readonly itemCount: number;
  readonly meta: string;
  readonly pending?: PendingRetro;
  readonly record?: RetroRecord;
}

export function retroStatusClass(status: RetroStatus): string {
  if (status === 'Pending') {
    return 'pending';
  }
  if (status === 'Submitted') {
    return 'answered';
  }
  if (status === 'Stale') {
    return 'stale';
  }
  return 'dismissed';
}

function itemCountLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'item' : 'items'}`;
}

function recordSummary(record: RetroRecord): string {
  if (record.status === 'Stale') {
    return 'superseded while pending';
  }
  if (record.status === 'Dismissed') {
    return 'skipped';
  }
  if (record.status === 'Redone') {
    return 'sent back for redo';
  }
  return `${String(retroAcceptedCount(record))} of ${String(record.items.length)} accepted`;
}

export function buildRetroEntries(
  pending: PendingRetro | null,
  records: readonly RetroRecord[],
): RetroEntry[] {
  const entries: RetroEntry[] = [];
  if (pending !== null) {
    const count = pending.items.length;
    entries.push({
      id: pending.id,
      kind: 'pending',
      status: 'Pending',
      timestamp: formatQuestionnaireTimestamp(pending.createdAt),
      snippet: pending.items[0]?.title ?? '',
      itemCount: count,
      meta: `${itemCountLabel(count)} · awaiting your review`,
      pending,
    });
  }
  const history = orderRetros(
    records.filter((record) => record.status !== 'Pending' && pending?.id !== record.id),
  );
  for (const record of history) {
    const count = record.items.length;
    entries.push({
      id: record.id,
      kind: 'history',
      status: record.status,
      timestamp: formatQuestionnaireTimestamp(record.resolvedAt ?? record.createdAt),
      snippet: record.items[0]?.title ?? '',
      itemCount: count,
      meta: `${itemCountLabel(count)} · ${recordSummary(record)}`,
      record,
    });
  }
  return entries;
}

export function resolveRetroSelection(
  entries: readonly RetroEntry[],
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

export interface RetroSelectionState {
  readonly selectedId: string | null;
  readonly pendingId: string | null;
}

export function updateRetroSelection(
  entries: readonly RetroEntry[],
  previous: RetroSelectionState,
): RetroSelectionState {
  const pending = entries.find((entry) => entry.kind === 'pending');
  const pendingId = pending?.id ?? null;
  if (pending !== undefined && pending.id !== previous.pendingId) {
    return { selectedId: pending.id, pendingId };
  }
  return {
    selectedId: resolveRetroSelection(entries, previous.selectedId),
    pendingId,
  };
}

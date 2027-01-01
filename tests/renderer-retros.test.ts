import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import {
  createRetroDraft,
  fillRetroDraftRecommendation,
  setRetroDraftFix,
} from '../src/shared/retro';
import type { PendingRetro, RetroRecord } from '../src/shared/retro';
import {
  RETRO_COPY,
  buildRetroEntries,
  resolveRetroSelection,
  retroStatusClass,
  updateRetroSelection,
} from '../src/renderer/retro-model';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const questionsSource = readFileSync(path.join(root, 'src/renderer/questions.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const sidebarSource = readFileSync(path.join(root, 'src/shared/sidebar.ts'), 'utf8');

const PENDING: PendingRetro = {
  id: 'r-pending',
  context: 'Wrap-up findings',
  createdAt: '2025-01-04T00:00:00.000Z',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
};

const DISMISSED: RetroRecord = {
  id: 'r-dismissed',
  status: 'Dismissed',
  context: 'Earlier wrap-up',
  items: [
    { title: 'Old first', finding: 'Old finding.' },
    { title: 'Old second', finding: 'Second old finding.' },
  ],
  createdAt: '2025-01-01T00:00:00.000Z',
  resolvedAt: '2025-01-02T00:00:00.000Z',
};

const STALE: RetroRecord = {
  id: 'r-stale',
  status: 'Stale',
  items: [{ title: 'Stale item', finding: 'Stale finding.' }],
  createdAt: '2025-01-02T00:00:00.000Z',
  resolvedAt: '2025-01-03T00:00:00.000Z',
};

const PENDING_RECORD: RetroRecord = {
  id: 'r-pending',
  status: 'Pending',
  items: PENDING.items,
  createdAt: PENDING.createdAt,
};

describe('Retro settled copy', () => {
  it('keeps the exact settled labels verbatim', () => {
    expect(RETRO_COPY.pendingHeader).toBe('Pending Retro');
    expect(RETRO_COPY.recommendationLabel).toBe('Recommendation');
    expect(RETRO_COPY.useRecommendation).toBe('Use recommendation');
    expect(RETRO_COPY.accepted).toBe('Accepted');
    expect(RETRO_COPY.skipped).toBe('Skipped');
    expect(RETRO_COPY.fixLabel).toBe('Accepted fix — leave blank to skip');
    expect(RETRO_COPY.fixPlaceholder).toBe(
      'Write the fix to accept this Retro Item, or leave blank to skip…',
    );
    expect(RETRO_COPY.remarksLabel).toBe('Remarks');
    expect(RETRO_COPY.dismiss).toBe('Dismiss');
  });
});

describe('Retro entry helpers', () => {
  it('builds pending first then history newest first, hiding Pending snapshot records', () => {
    const entries = buildRetroEntries(PENDING, [DISMISSED, STALE, PENDING_RECORD]);

    expect(entries.map((entry) => [entry.id, entry.kind, entry.status])).toEqual([
      ['r-pending', 'pending', 'Pending'],
      ['r-stale', 'history', 'Stale'],
      ['r-dismissed', 'history', 'Dismissed'],
    ]);
    expect(entries[0]?.itemCount).toBe(2);
    expect(entries[0]?.meta).toBe('2 items · awaiting your review');
    expect(entries[0]?.snippet).toBe('Tighten the seam');
    expect(entries[1]?.meta).toBe('1 item · superseded while pending');
    expect(entries[2]?.meta).toBe('2 items · skipped');
    expect(entries.every((entry) => entry.timestamp.length > 0)).toBe(true);
  });

  it('defaults selection to pending when present and to newest history otherwise', () => {
    const entries = buildRetroEntries(PENDING, [DISMISSED, STALE]);
    const history = buildRetroEntries(null, [DISMISSED, STALE]);

    expect(resolveRetroSelection(entries, null)).toBe('r-pending');
    expect(resolveRetroSelection(entries, 'r-stale')).toBe('r-stale');
    expect(resolveRetroSelection(entries, 'missing')).toBe('r-pending');
    expect(resolveRetroSelection(history, null)).toBe('r-stale');
    expect(resolveRetroSelection([], null)).toBeNull();
  });

  it('selects a newly pending Retro and falls back after it resolves', () => {
    const history = buildRetroEntries(null, [DISMISSED, STALE]);
    const withPending = buildRetroEntries(PENDING, [DISMISSED, STALE]);
    const historySelection = updateRetroSelection(history, {
      selectedId: 'r-dismissed',
      pendingId: null,
    });
    expect(historySelection).toEqual({ selectedId: 'r-dismissed', pendingId: null });

    expect(updateRetroSelection(withPending, historySelection)).toEqual({
      selectedId: 'r-pending',
      pendingId: 'r-pending',
    });

    expect(
      updateRetroSelection(history, {
        selectedId: 'r-pending',
        pendingId: 'r-pending',
      }),
    ).toEqual({ selectedId: 'r-stale', pendingId: null });
  });

  it('reuses the existing Questionnaire status pill vocabulary', () => {
    expect(retroStatusClass('Pending')).toBe('pending');
    expect(retroStatusClass('Submitted')).toBe('answered');
    expect(retroStatusClass('Stale')).toBe('stale');
    expect(retroStatusClass('Dismissed')).toBe('dismissed');
    expect(retroStatusClass('Redone')).toBe('dismissed');
  });

  it('drives accepted/skipped live from the fix field and fills from the recommendation', () => {
    const draft = createRetroDraft(PENDING);
    const filled = fillRetroDraftRecommendation(draft, PENDING, 0);
    expect(filled.fixes).toEqual(['Move ownership into the store.', '']);
    const cleared = setRetroDraftFix(filled, 0, '   ');
    expect(cleared.fixes[0]).toBe('   ');
  });
});

describe('Feedback Tab Retro rendering guards', () => {
  it('renders the Retros section with a master-detail view and empty state', () => {
    const retros = functionBody(questionsSource, 'buildRetrosContent');
    expect(retros).toContain('buildRetrosEmptyState()');
    expect(retros).toContain('RETRO_COPY.railTitle');
    expect(retros).toContain('buildRetroEntryRow(');
    expect(retros).toContain('buildPendingRetroDetail(');
    expect(retros).toContain('buildRetroRecordDetail(');
    const renderPane = functionBody(questionsSource, 'renderQuestionsPane');
    expect(renderPane).toContain('buildRetroEntries(');
    expect(renderPane).toContain('buildRetrosContent(');
  });

  it('renders the Pending Retro detail with the exact copy, editable fix fields and live badge', () => {
    const detail = functionBody(questionsSource, 'buildPendingRetroDetail');
    for (const key of [
      'RETRO_COPY.pendingHeader',
      'RETRO_COPY.recommendationLabel',
      'RETRO_COPY.useRecommendation',
      'RETRO_COPY.fixLabel',
      'RETRO_COPY.fixPlaceholder',
      'RETRO_COPY.remarksLabel',
      'RETRO_COPY.dismiss',
    ]) {
      expect(detail).toContain(key);
    }
    expect(functionBody(questionsSource, 'retroBadgeText')).toContain('isRetroItemAccepted(');
    expect(detail).toContain('syncRetroBadge(');
    expect(detail).toContain("fixInput.addEventListener('input'");
    expect(detail).toContain('setRetroDraftFix(');
    expect(detail).toContain('fillRetroDraftRecommendation(');
    expect(detail).toContain('setRetroDraftRemarks(');
    expect(detail).toContain('actions.storeRetroDraft(');
    expect(detail).toContain('actions.dismissRetro(pending)');
  });

  it('omits unwired actions from this slice', () => {
    const combined = `${questionsSource}\n${rendererSource}`;
    for (const forbidden of [
      'Submit & redo',
      'Open fixing Draft Session',
      'Your additions — sent for investigation',
      '+ Add item',
      'to investigate — not part of handoff',
      'Retro Additions are never accepted here',
      'Show handoff file',
    ]) {
      expect(combined).not.toContain(forbidden);
    }
    const detail = functionBody(questionsSource, 'buildPendingRetroDetail');
    expect(detail).not.toContain('RETRO_COPY.submit');
    expect(detail).not.toContain('buildRetroAddition');
  });

  it('renders Dismissed and Stale Retros as read-only summaries with no actions', () => {
    const detail = functionBody(questionsSource, 'buildRetroRecordDetail');
    expect(detail).not.toContain("'textarea'");
    expect(detail).not.toContain("'input'");
    expect(detail).not.toContain('createButton(');
    expect(detail).toContain('RETRO_COPY.readOnlyPrefix');
    expect(detail).toContain('RETRO_COPY.staleNote');
    expect(detail).toContain('RETRO_COPY.dismissedNote');
    expect(detail).toContain("record.status === 'Stale'");
    expect(detail).toContain("record.status === 'Dismissed'");
    expect(detail).toContain('record.remarks');
  });

  it('reuses the Questionnaire status pill classes and keeps the pending accent', () => {
    const pill = functionBody(questionsSource, 'buildRetroStatusPill');
    expect(pill).toContain('questionnaire-status');
    expect(pill).toContain('retroStatusClass(status)');
    expect(styleSource).toContain('.retro-item-badge.accepted');
    expect(styleSource).not.toContain('purple');
  });
});

describe('Feedback Tab Retro wiring', () => {
  it('tracks per-Session Retro snapshots, drafts and subscriptions', () => {
    expect(rendererSource).toContain(
      'const sessionRetros = new Map<string, readonly RetroRecord[]>();',
    );
    expect(rendererSource).toContain('window.pocockpit.onRetroChanged(applyRetroSnapshot);');
    expect(functionBody(rendererSource, 'ensureRetroSnapshot')).toContain(
      'window.pocockpit.getRetroSnapshot(sessionId)',
    );
    const applySnapshot = functionBody(rendererSource, 'applyRetroSnapshot');
    expect(applySnapshot).toContain('sessionRetros.set(snapshot.sessionId, snapshot.records)');
    expect(applySnapshot).toContain("record.status !== 'Pending'");
    expect(applySnapshot).toContain('retroDrafts.delete(record.id)');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('ensureRetroSnapshot(snapshot.focusedSessionId)');
    expect(applyCatalog).toContain('pruneResolvedRetroDrafts(snapshot)');
    const dismiss = functionBody(rendererSource, 'dismissPendingRetro');
    expect(dismiss).toContain('window.pocockpit.dismissRetro(sessionId, pending.id)');
    expect(dismiss).toContain('if (!accepted)');
    expect(dismiss).toContain('retroDrafts.delete(pending.id)');
    expect(dismiss).toContain('render(false)');
  });

  it('counts Retros and pending Retros on the Feedback tab and auto-expands the Retros section', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('buildRetroEntries(pendingRetro, retroRecords)');
    expect(sync).toContain('questionnaireEntries.length + retroEntries.length');
    expect(sync).toContain('pendingQuestionnaire !== null || pendingRetro !== null');
    const renderPane = functionBody(rendererSource, 'renderQuestionsPaneForFocused');
    expect(renderPane).toContain('updateRetroSelection(');
    expect(renderPane).toContain('retroCount: retroEntries.length');
    expect(renderPane).toContain('pendingRetroId: retroPending?.id ?? null');
    expect(renderPane).toContain('retroSelectedId: selectedRetroId');
    expect(renderPane).toContain('dismissRetro:');
    expect(renderPane).toContain('void dismissPendingRetro(focusedId, entry)');
    expect(renderPane).toContain('retroDrafts.set(entry.id, draft)');
    expect(renderPane).toContain('retroPending,');
    expect(renderPane).toContain('retroRecords,');
  });

  it('surfaces a pending Retro on the Session waiting indicator', () => {
    expect(sidebarSource).toContain('session.pendingRetro !== undefined');
    expect(sidebarSource).toContain('session.pendingQuestionnaire !== undefined');
    expect(html).toContain('Feedback <span id="questionnaire-count"');
  });
});

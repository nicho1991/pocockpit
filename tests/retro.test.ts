import { describe, expect, it } from 'vitest';

import {
  RETRO_CONTEXT_MAX_LENGTH,
  RETRO_MAX_ITEMS,
  RETROS_STATE_VERSION,
  createRetroDraft,
  fillRetroDraftRecommendation,
  isRetroItemAccepted,
  orderRetros,
  parsePendingRetro,
  parseRetroRecord,
  parseRetrosState,
  pendingRetroOf,
  resolveRetroRecord,
  retroAcceptedCount,
  retroDismissedTranscriptRow,
  retroPendingTranscriptRow,
  retroResultText,
  retroStaleTranscriptRow,
  retroSubmittedTranscriptRow,
  retroToolDetails,
  serializeRetrosState,
  setRetroDraftFix,
  setRetroDraftRemarks,
  staleRetroRecord,
  toPendingRetro,
  validateRetroParams,
} from '../src/shared/retro';
import type { PendingRetro, RetroRecord, RetroResolution, RetrosState } from '../src/shared/retro';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';

const INPUT = {
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
};

const PENDING: PendingRetro = {
  id: 'r-1',
  context: 'Wrap-up findings',
  items: INPUT.items,
  createdAt: CREATED_AT,
};

const DISMISSED: RetroRecord = {
  id: 'r-2',
  status: 'Dismissed',
  context: 'Wrap-up findings',
  items: [
    { title: 'Tighten the seam', finding: 'Two modules own the same state.' },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
  createdAt: CREATED_AT,
  resolvedAt: RESOLVED_AT,
};

function pendingRecordOf(pending: PendingRetro): RetroRecord {
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    items: pending.items.map((item) => ({
      title: item.title,
      finding: item.finding,
      ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
    })),
    createdAt: pending.createdAt,
  };
}

describe('validateRetroParams', () => {
  it('accepts a well-formed Retro and keeps the agent item order', () => {
    const result = validateRetroParams({
      context: '  Wrap-up findings  ',
      items: [
        { title: '  First  ', finding: '  Evidence one  ', recommendation: '  Fix one  ' },
        { title: 'Second', finding: 'Evidence two' },
      ],
    });

    expect(result).toEqual({
      ok: true,
      value: {
        context: 'Wrap-up findings',
        items: [
          { title: 'First', finding: 'Evidence one', recommendation: 'Fix one' },
          { title: 'Second', finding: 'Evidence two' },
        ],
      },
    });
  });

  it('rejects malformed params without mutating the item order', () => {
    expect(validateRetroParams('nope')).toEqual({
      ok: false,
      error: 'Retro details must be an object.',
    });
    expect(validateRetroParams({ items: [] })).toEqual({
      ok: false,
      error: 'A Retro needs at least one Retro Item.',
    });
    expect(validateRetroParams({ items: 'nope' })).toEqual({
      ok: false,
      error: 'Retro Items must be an array.',
    });
    expect(validateRetroParams({ context: '', items: INPUT.items }).ok).toBe(false);
    expect(
      validateRetroParams({ context: 'x'.repeat(RETRO_CONTEXT_MAX_LENGTH + 1), items: INPUT.items })
        .ok,
    ).toBe(false);
    expect(
      validateRetroParams({
        items: Array.from({ length: RETRO_MAX_ITEMS + 1 }, () => ({ title: 't', finding: 'f' })),
      }).ok,
    ).toBe(false);
    expect(validateRetroParams({ items: ['nope'] }).ok).toBe(false);
    expect(validateRetroParams({ items: [{ title: '', finding: 'f' }] }).ok).toBe(false);
    expect(validateRetroParams({ items: [{ title: 't', finding: '  ' }] }).ok).toBe(false);
    expect(
      validateRetroParams({ items: [{ title: 't', finding: 'f', recommendation: ' ' }] }).ok,
    ).toBe(false);
  });
});

describe('accepted vs skipped rule', () => {
  it('treats a non-empty accepted fix as accepted and a blank field as skipped', () => {
    expect(isRetroItemAccepted('  Ship it  ')).toBe(true);
    expect(isRetroItemAccepted('')).toBe(false);
    expect(isRetroItemAccepted('   ')).toBe(false);
    expect(isRetroItemAccepted(undefined)).toBe(false);
  });

  it('counts accepted items on a record', () => {
    const submitted = resolveRetroRecord(
      pendingRecordOf(PENDING),
      { outcome: 'Submitted', fixes: ['Only this one', '   '], remarks: '  Ship it  ' },
      RESOLVED_AT,
    );
    expect(retroAcceptedCount(submitted)).toBe(1);
    expect(submitted.items[0]?.acceptedFix).toBe('Only this one');
    expect(submitted.items[1] !== undefined && 'acceptedFix' in submitted.items[1]).toBe(false);
    expect(submitted.remarks).toBe('Ship it');
  });
});

describe('persisted Retro state', () => {
  it('round-trips resolved records without changing their item order', () => {
    const submitted = resolveRetroRecord(
      pendingRecordOf(PENDING),
      { outcome: 'Submitted', fixes: ['Ship the seam', ''], remarks: 'Go' },
      RESOLVED_AT,
    );
    const state: RetrosState = {
      version: RETROS_STATE_VERSION,
      sessions: {
        a1: [DISMISSED, submitted],
      },
    };

    const parsed = parseRetrosState(serializeRetrosState(state));

    expect(parsed).toEqual(state);
    expect(parsed?.sessions['a1']?.[1]?.items.map((item) => item.title)).toEqual([
      'Tighten the seam',
      'Drop dead copy',
    ]);
  });

  it('normalizes Pending to Stale on load and drops malformed records safely', () => {
    const parsed = parseRetrosState({
      version: RETROS_STATE_VERSION,
      sessions: {
        a1: [
          pendingRecordOf(PENDING),
          DISMISSED,
          { id: 'bad' },
          { ...pendingRecordOf(PENDING), id: 'r-1' },
        ],
        broken: 'nope',
      },
    });

    expect(parsed?.sessions['a1']?.map((record) => [record.id, record.status])).toEqual([
      ['r-1', 'Stale'],
      ['r-2', 'Dismissed'],
    ]);
    expect(parsed?.sessions['a1']?.[0]?.resolvedAt).toBe(CREATED_AT);
    expect(parsed?.sessions['broken']).toBeUndefined();
    expect(parseRetrosState({ version: 99, sessions: {} })).toBeNull();
    expect(parseRetrosState(null)).toBeNull();
    expect(parseRetrosState({ version: RETROS_STATE_VERSION, sessions: [] })).toBeNull();
  });

  it('parses pending Retros and rejects malformed ones', () => {
    expect(parsePendingRetro(PENDING)).toEqual(PENDING);
    expect(parsePendingRetro({ ...PENDING, items: [] })).toBeNull();
    expect(parsePendingRetro({ ...PENDING, items: [{ title: 'x' }] })).toBeNull();
    expect(parsePendingRetro({ ...PENDING, context: '  ' })).toBeNull();
    expect(parsePendingRetro(null)).toBeNull();
  });

  it('parses a persisted record and ignores unknown statuses', () => {
    expect(parseRetroRecord(DISMISSED)).toEqual(DISMISSED);
    expect(parseRetroRecord({ ...DISMISSED, status: 'Bogus' })).toBeNull();
    expect(parseRetroRecord(null)).toBeNull();
  });
});

describe('Retro resolution and stale helpers', () => {
  it('resolves Pending as Dismissed without fixes or remarks', () => {
    const resolved = resolveRetroRecord(
      pendingRecordOf(PENDING),
      { outcome: 'Dismissed', fixes: ['ignored'], remarks: 'ignored' },
      RESOLVED_AT,
    );
    expect(resolved).toEqual({
      id: 'r-1',
      status: 'Dismissed',
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('resolves Pending as Submitted and Redone while keeping only non-empty fixes', () => {
    const resolution: RetroResolution = {
      outcome: 'Redone',
      fixes: ['  Final fix  ', ''],
      remarks: '  Please redo  ',
    };
    const resolved = resolveRetroRecord(pendingRecordOf(PENDING), resolution, RESOLVED_AT);
    expect(resolved.status).toBe('Redone');
    expect(resolved.items[0]?.acceptedFix).toBe('Final fix');
    expect(resolved.items[1] !== undefined && 'acceptedFix' in resolved.items[1]).toBe(false);
    expect(resolved.remarks).toBe('Please redo');
    expect(resolveRetroRecord(resolved, { outcome: 'Dismissed' }, RESOLVED_AT)).toBe(resolved);
  });

  it('marks only Pending records Stale', () => {
    expect(staleRetroRecord(pendingRecordOf(PENDING), RESOLVED_AT)).toEqual({
      ...pendingRecordOf(PENDING),
      status: 'Stale',
      resolvedAt: RESOLVED_AT,
    });
    expect(staleRetroRecord(DISMISSED, RESOLVED_AT)).toBe(DISMISSED);
  });

  it('projects only Pending records to PendingRetro', () => {
    expect(toPendingRetro(pendingRecordOf(PENDING))).toEqual(PENDING);
    expect(toPendingRetro(DISMISSED)).toBeNull();
  });

  it('orders Pending first then newest resolved first', () => {
    const older = { ...DISMISSED, id: 'r-old', resolvedAt: '2026-12-30T09:00:00.000Z' };
    const pending = pendingRecordOf(PENDING);
    expect(orderRetros([older, DISMISSED, pending]).map((record) => record.id)).toEqual([
      'r-1',
      'r-2',
      'r-old',
    ]);
    expect(pendingRetroOf([older, pending])?.id).toBe('r-1');
    expect(pendingRetroOf([older])).toBeNull();
  });
});

describe('Retro result text, tool details and transcript rows', () => {
  it('describes each status for the agent', () => {
    const pending = pendingRecordOf(PENDING);
    expect(retroResultText(pending)).toContain('pending');
    expect(retroResultText(DISMISSED)).toContain('skipped it');
    expect(retroResultText(staleRetroRecord(pending, RESOLVED_AT))).toContain('superseded');
    const submitted = resolveRetroRecord(
      pending,
      { outcome: 'Submitted', fixes: ['Ship the seam', ''], remarks: 'Go' },
      RESOLVED_AT,
    );
    expect(retroResultText(submitted)).toContain('Retro submitted.');
    expect(retroResultText(submitted)).toContain('Accepted fix: Ship the seam');
    expect(retroResultText(submitted)).toContain('Accepted fix: Skipped');
    expect(retroResultText(submitted)).toContain('Remarks: Go');
  });

  it('projects tool details and transcript rows', () => {
    expect(retroToolDetails(DISMISSED)).toEqual({
      id: 'r-2',
      status: 'Dismissed',
      context: 'Wrap-up findings',
      items: DISMISSED.items,
    });
    expect(retroPendingTranscriptRow(1)).toBe('[retro] 1 pending · 1 item · awaiting your review');
    expect(retroPendingTranscriptRow(2)).toBe('[retro] 1 pending · 2 items · awaiting your review');
    expect(retroDismissedTranscriptRow()).toBe('[retro] dismissed · continuing');
    expect(retroStaleTranscriptRow()).toBe('[retro] superseded');
    expect(retroSubmittedTranscriptRow(DISMISSED)).toBe(
      '[retro] 0 of 2 items accepted · continuing',
    );
  });
});

describe('Retro draft helpers', () => {
  it('edits a fix, fills the recommendation and updates remarks', () => {
    const draft = createRetroDraft(PENDING);
    expect(draft).toEqual({ fixes: ['', ''], remarks: '' });
    expect(setRetroDraftFix(draft, 1, 'Mine').fixes).toEqual(['', 'Mine']);
    expect(setRetroDraftFix(draft, 5, 'Out of range')).toBe(draft);
    expect(fillRetroDraftRecommendation(draft, PENDING, 0).fixes).toEqual([
      'Move ownership into the store.',
      '',
    ]);
    expect(fillRetroDraftRecommendation(draft, PENDING, 1)).toBe(draft);
    expect(setRetroDraftRemarks(draft, 'More context').remarks).toBe('More context');
  });
});

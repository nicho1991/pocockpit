import { describe, expect, it } from 'vitest';

import {
  RETRO_ADDITIONS_BLOCKING_HINT,
  RETRO_ADDITION_DESCRIPTION_MAX_LENGTH,
  RETRO_ADDITION_NOTE_MAX_LENGTH,
  RETRO_CONTEXT_MAX_LENGTH,
  RETRO_EMPTY_ACCEPTED_HINT,
  RETRO_FIX_MAX_LENGTH,
  RETRO_MAX_ITEMS,
  RETRO_REDO_GUIDANCE,
  RETRO_REMARKS_MAX_LENGTH,
  RETROS_STATE_VERSION,
  addRetroDraftAddition,
  createRetroDraft,
  fillRetroDraftRecommendation,
  isRetroItemAccepted,
  linkRedoneFollowUp,
  normalizeRetroAdditions,
  orderRetros,
  parsePendingRetro,
  parseRetroAddition,
  parseRetroRecord,
  parseRetrosState,
  pendingRetroOf,
  resolveRetroRecord,
  retroAcceptedCount,
  retroDismissedTranscriptRow,
  retroPendingTranscriptRow,
  retroRedoneTranscriptRow,
  retroResultText,
  retroStaleTranscriptRow,
  retroSubmitBlockedReason,
  retroSubmittedTranscriptRow,
  retroToolDetails,
  removeRetroDraftAddition,
  retroDraftCounts,
  serializeRetrosState,
  setRetroDraftAdditionDescription,
  setRetroDraftAdditionNote,
  setRetroDraftFix,
  setRetroDraftRemarks,
  staleRetroRecord,
  toPendingRetro,
  validateRetroParams,
} from '../src/shared/retro';
import type {
  PendingRetro,
  RetroAddition,
  RetroRecord,
  RetroResolution,
  RetrosState,
} from '../src/shared/retro';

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
    expect(draft).toEqual({ fixes: ['', ''], remarks: '', additions: [] });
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

describe('Retro Additions', () => {
  const additions: readonly RetroAddition[] = [
    { id: 'addition-1', description: '  Check the rail  ', note: '  Near the top  ' },
    { id: 'addition-2', description: '   ' },
  ];

  it('adds, edits and removes Retro Additions in the draft', () => {
    const empty = createRetroDraft(PENDING);
    const added = addRetroDraftAddition(empty, 'addition-1');
    expect(added.additions).toEqual([{ id: 'addition-1', description: '' }]);
    expect(addRetroDraftAddition(added, 'addition-1')).toBe(added);
    expect(addRetroDraftAddition(added, '  ')).toBe(added);

    const described = setRetroDraftAdditionDescription(added, 'addition-1', 'Check the rail');
    expect(described.additions).toEqual([{ id: 'addition-1', description: 'Check the rail' }]);
    expect(setRetroDraftAdditionDescription(described, 'missing', 'x')).toBe(described);

    const noted = setRetroDraftAdditionNote(described, 'addition-1', 'Near the top');
    expect(noted.additions).toEqual([
      { id: 'addition-1', description: 'Check the rail', note: 'Near the top' },
    ]);
    expect(setRetroDraftAdditionNote(noted, 'addition-1', '').additions).toEqual([
      { id: 'addition-1', description: 'Check the rail' },
    ]);

    expect(removeRetroDraftAddition(noted, 'addition-1').additions).toEqual([]);
    expect(removeRetroDraftAddition(noted, 'missing')).toBe(noted);
  });

  it('never counts Retro Additions as accepted Retro Items', () => {
    const draft = setRetroDraftFix(
      addRetroDraftAddition(
        setRetroDraftAdditionDescription(createRetroDraft(PENDING), 'addition-1', 'Look closer'),
        'addition-1',
      ),
      1,
      'Mine',
    );
    const counts = retroDraftCounts(PENDING, draft);
    expect(counts.accepted).toBe(1);
    expect(counts.skipped).toBe(1);
    expect(counts.additions).toBe(1);
    expect(counts.canSubmit).toBe(false);
  });

  it('gates Submit on zero accepted items and on pending Retro Additions', () => {
    const blank = retroDraftCounts(PENDING, createRetroDraft(PENDING));
    expect(blank.accepted).toBe(0);
    expect(blank.skipped).toBe(2);
    expect(blank.canSubmit).toBe(false);
    expect(blank.blockedReason).toBe(RETRO_EMPTY_ACCEPTED_HINT);
    expect(blank.counterHint).toBe('0 accepted · 2 skipped — Submit writes the Retro Handoff.');

    const accepted = setRetroDraftFix(createRetroDraft(PENDING), 0, 'Ship it');
    const ready = retroDraftCounts(PENDING, accepted);
    expect(ready.canSubmit).toBe(true);
    expect(ready.blockedReason).toBeUndefined();
    expect(ready.counterHint).toBe('1 accepted · 1 skipped — Submit writes the Retro Handoff.');

    const withAddition = addRetroDraftAddition(accepted, 'addition-1');
    const blocked = retroDraftCounts(PENDING, withAddition);
    expect(blocked.canSubmit).toBe(false);
    expect(blocked.blockedReason).toBe(RETRO_ADDITIONS_BLOCKING_HINT);
    expect(blocked.counterHint).toBe('1 accepted · 1 skipped — Submit writes the Retro Handoff.');
  });

  it('rejects gated Submit requests at the shared model level', () => {
    expect(retroSubmitBlockedReason(['', '   '], [])).toBe(RETRO_EMPTY_ACCEPTED_HINT);
    expect(retroSubmitBlockedReason([], [])).toBe(RETRO_EMPTY_ACCEPTED_HINT);
    expect(
      retroSubmitBlockedReason(['Ship it'], [{ id: 'addition-1', description: 'Check the rail' }]),
    ).toBe(RETRO_ADDITIONS_BLOCKING_HINT);
    expect(retroSubmitBlockedReason(['Ship it', ''], [])).toBeUndefined();
  });

  it('round-trips a Submitted Retro handoff path and document through parse and serialize', () => {
    const submitted: RetroRecord = {
      id: 'r-submitted',
      status: 'Submitted',
      context: 'Wrap-up findings',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' }],
      remarks: 'About to ship',
      handoffPath: '/home/tester/.pi/agent/handoffs/pocockpit.md',
      handoffDocument: '/implement, read /home/tester/.pi/agent/handoffs/pocockpit.md\n',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const state: RetrosState = {
      version: RETROS_STATE_VERSION,
      sessions: { a1: [submitted] },
    };

    expect(serializeRetrosState(state)).toEqual(state);
    expect(parseRetrosState(serializeRetrosState(state))).toEqual(state);
  });

  it('normalizes Retro Additions before they are stored or sent back', () => {
    expect(normalizeRetroAdditions(additions)).toEqual([
      { id: 'addition-1', description: 'Check the rail', note: 'Near the top' },
    ]);
  });

  it('keeps Retro Additions on a Redone record and out of a Submitted record', () => {
    const redone = resolveRetroRecord(
      pendingRecordOf(PENDING),
      {
        outcome: 'Redone',
        fixes: ['Ship the seam', ''],
        remarks: 'Please redo',
        additions,
      },
      RESOLVED_AT,
    );
    expect(redone.additions).toEqual([
      { id: 'addition-1', description: 'Check the rail', note: 'Near the top' },
    ]);
    const submitted = resolveRetroRecord(
      pendingRecordOf(PENDING),
      { outcome: 'Submitted', fixes: ['Ship the seam', ''], additions },
      RESOLVED_AT,
    );
    expect(submitted.additions).toBeUndefined();
  });

  it('links a Redone record awaiting a follow-up to the new Pending Retro id', () => {
    const older: RetroRecord = {
      id: 'r-old',
      status: 'Redone',
      items: [{ title: 'Old', finding: 'Old finding.' }],
      createdAt: CREATED_AT,
      resolvedAt: '2026-12-30T09:00:00.000Z',
    };
    const newer: RetroRecord = {
      ...older,
      id: 'r-new',
      resolvedAt: RESOLVED_AT,
    };
    const dismissed = DISMISSED;

    const linked = linkRedoneFollowUp([older, newer, dismissed], 'r-follow-up');

    expect(linked.map((record) => [record.id, record.followUpId])).toEqual([
      ['r-old', undefined],
      ['r-new', 'r-follow-up'],
      ['r-2', undefined],
    ]);
    expect(
      linkRedoneFollowUp(linked, 'r-other').map((record) => [record.id, record.followUpId]),
    ).toEqual([
      ['r-old', 'r-other'],
      ['r-new', 'r-follow-up'],
      ['r-2', undefined],
    ]);
  });

  it('round-trips Redone records with additions and a follow-up pointer', () => {
    const redone: RetroRecord = {
      ...resolveRetroRecord(
        pendingRecordOf(PENDING),
        { outcome: 'Redone', fixes: ['Ship the seam', ''], remarks: 'Please redo', additions },
        RESOLVED_AT,
      ),
      followUpId: 'r-follow-up',
    };
    const state: RetrosState = {
      version: RETROS_STATE_VERSION,
      sessions: { a1: [redone] },
    };

    const parsed = parseRetrosState(serializeRetrosState(state));

    expect(parsed).toEqual(state);
    expect(parsed?.sessions['a1']?.[0]?.status).toBe('Redone');
  });

  it('rejects malformed persisted Retro Additions', () => {
    const record: RetroRecord = {
      id: 'r-1',
      status: 'Redone',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.' }],
      additions: [{ id: 'addition-1', description: 'Check the rail' }],
      createdAt: CREATED_AT,
    };
    expect(parseRetroRecord(record)).toEqual(record);
    expect(parseRetroRecord({ ...record, additions: 'nope' })).toBeNull();
    expect(parseRetroRecord({ ...record, additions: [{ description: 'no id' }] })).toBeNull();
    expect(parseRetroRecord({ ...record, additions: [{ id: 'a', description: 7 }] })).toBeNull();
  });
});

describe('Retro follow-up carrying', () => {
  const carried: PendingRetro = {
    id: 'r-follow-up',
    createdAt: RESOLVED_AT,
    items: [
      {
        title: 'Tighten the seam',
        finding: 'Two modules own the same state.',
        recommendation: 'Move ownership into the store.',
        acceptedFix: 'Ship the seam',
      },
      { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
    ],
  };

  it('accepts a carried acceptedFix per Retro Item and rejects a blank one', () => {
    const result = validateRetroParams({
      items: [
        { title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: '  Ship the seam  ' },
        { title: 'Drop dead copy', finding: 'Evidence.' },
      ],
    });
    expect(result).toEqual({
      ok: true,
      value: {
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Evidence.',
            acceptedFix: 'Ship the seam',
          },
          { title: 'Drop dead copy', finding: 'Evidence.' },
        ],
      },
    });

    const blank = validateRetroParams({
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: '   ' }],
    });
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.error).toContain('acceptedFix');
    }
  });

  it('parses a pending Retro carrying prior accepted fixes', () => {
    expect(parsePendingRetro(carried)).toEqual(carried);
    expect(
      parsePendingRetro({
        ...carried,
        items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: '   ' }],
      }),
    ).toEqual({
      id: 'r-follow-up',
      createdAt: RESOLVED_AT,
      items: [{ title: 'Tighten the seam', finding: 'Evidence.' }],
    });
  });

  it('pre-fills the draft fix fields from carried answers so answered items read Accepted', () => {
    const draft = createRetroDraft(carried);
    expect(draft.fixes).toEqual(['Ship the seam', '']);
    expect(isRetroItemAccepted(draft.fixes[0])).toBe(true);
    expect(isRetroItemAccepted(draft.fixes[1])).toBe(false);
    expect(retroDraftCounts(carried, draft).counterHint).toBe(
      '1 accepted · 1 skipped — Submit writes the Retro Handoff.',
    );
  });
});

describe('Retro redo message', () => {
  const redone: RetroRecord = resolveRetroRecord(
    pendingRecordOf(PENDING),
    {
      outcome: 'Redone',
      fixes: ['  Ship the seam  ', ''],
      remarks: 'Please redo',
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
    },
    RESOLVED_AT,
  );

  it('sends accepted fixes, skipped items, Remarks and Retro Additions with redo guidance', () => {
    const text = retroResultText(redone);
    expect(text).toContain('Retro sent back for redo.');
    expect(text).toContain('Retro Item 1: Tighten the seam');
    expect(text).toContain('Accepted fix: Ship the seam');
    expect(text).toContain('Retro Item 2: Drop dead copy');
    expect(text).toContain('Accepted fix: Skipped');
    expect(text).toContain('Retro Additions:');
    expect(text).toContain('- Check the rail');
    expect(text).toContain('Note: Near the top');
    expect(text).toContain('Remarks: Please redo');
    expect(text).toContain(RETRO_REDO_GUIDANCE);
    expect(RETRO_REDO_GUIDANCE).toContain('acceptedFix');
    expect(RETRO_REDO_GUIDANCE).toContain('keep skipped items blank');
    expect(RETRO_REDO_GUIDANCE).toContain('re-present each Retro Addition');
  });

  it('reports tool details including additions and a redo transcript row', () => {
    expect(retroToolDetails(redone).additions).toEqual(redone.additions);
    expect(retroRedoneTranscriptRow(redone)).toBe(
      '[retro] sent back for redo · 1 of 2 items accepted',
    );
  });
});

describe('Retro length validation', () => {
  it('enforces the acceptedFix limit in validateRetroParams', () => {
    const over = validateRetroParams({
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Evidence.',
          acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH + 1),
        },
      ],
    });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.error).toBe(
        `Retro Item 1 acceptedFix must be at most ${String(RETRO_FIX_MAX_LENGTH)} characters.`,
      );
    }
    expect(
      validateRetroParams({
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Evidence.',
            acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH),
          },
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects over-limit Retro Additions at parseRetroAddition', () => {
    expect(
      parseRetroAddition({
        id: 'addition-1',
        description: 'x'.repeat(RETRO_ADDITION_DESCRIPTION_MAX_LENGTH),
      }),
    ).not.toBeNull();
    expect(
      parseRetroAddition({
        id: 'addition-1',
        description: 'x'.repeat(RETRO_ADDITION_DESCRIPTION_MAX_LENGTH + 1),
      }),
    ).toBeNull();
    expect(
      parseRetroAddition({
        id: 'addition-1',
        description: 'Check the rail',
        note: 'x'.repeat(RETRO_ADDITION_NOTE_MAX_LENGTH),
      }),
    ).not.toBeNull();
    expect(
      parseRetroAddition({
        id: 'addition-1',
        description: 'Check the rail',
        note: 'x'.repeat(RETRO_ADDITION_NOTE_MAX_LENGTH + 1),
      }),
    ).toBeNull();
  });

  it('rejects an over-limit carried acceptedFix in parsePendingRetro', () => {
    expect(
      parsePendingRetro({
        id: 'r-follow-up',
        createdAt: RESOLVED_AT,
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Evidence.',
            acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH + 1),
          },
        ],
      }),
    ).toBeNull();
  });

  it('tolerates over-limit accepted fixes and Remarks when hydrating persisted records', () => {
    const record: RetroRecord = {
      id: 'r-submitted',
      status: 'Submitted',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Evidence.',
          acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH + 1),
        },
      ],
      remarks: 'x'.repeat(RETRO_REMARKS_MAX_LENGTH + 1),
      handoffPath: '/tmp/handoffs/pocockpit.md',
      handoffDocument: '/implement, read /tmp/handoffs/pocockpit.md\n',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };

    const parsed = parseRetroRecord(record);

    expect(parsed?.items).toEqual([{ title: 'Tighten the seam', finding: 'Evidence.' }]);
    expect(parsed?.remarks).toBeUndefined();
  });
});

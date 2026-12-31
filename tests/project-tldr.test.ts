import { describe, expect, it } from 'vitest';

import {
  buildProjectTldrWriterPrompt,
  cancelProjectTldr,
  idleProjectTldrCoordinatorState,
  parseProjectTldrRecord,
  projectTldrRefreshRequestForTurn,
  projectTldrView,
  requestProjectTldrRefresh,
  settleProjectTldrWriter,
  validateProjectTldrParagraph,
} from '../src/shared/project-tldr';
import type { ProjectTldrRecord } from '../src/shared/project-tldr';

const PARAGRAPH =
  'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';

const READY: ProjectTldrRecord = {
  paragraph: PARAGRAPH,
  lastAttempt: 'succeeded',
};

const FAILED_WITH_PRIOR: ProjectTldrRecord = {
  paragraph: PARAGRAPH,
  lastAttempt: 'failed',
};

describe('Project TLDR view projection', () => {
  it('shows the stored paragraph with no status when ready', () => {
    expect(projectTldrView(READY, false)).toEqual({
      state: 'ready',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: null,
      statusLabel: null,
      showBand: true,
    });
  });

  it('shows the missing placeholder when no TLDR has ever been written', () => {
    expect(projectTldrView(null, false)).toEqual({
      state: 'missing',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      status: null,
      statusLabel: null,
      showBand: true,
    });
  });

  it('collapses a failed attempt with no prior paragraph into missing', () => {
    const failedFirstAttempt: ProjectTldrRecord = { paragraph: null, lastAttempt: 'failed' };
    expect(projectTldrView(failedFirstAttempt, false)).toEqual({
      state: 'missing',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      status: null,
      statusLabel: null,
      showBand: true,
    });
  });

  it('shows only the heading and updating note for a first update with no prior text', () => {
    expect(projectTldrView(null, true)).toEqual({
      state: 'firstUpdate',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: null,
      status: 'updating',
      statusLabel: 'Updating TLDR…',
      showBand: false,
    });
    expect(projectTldrView({ paragraph: null, lastAttempt: 'failed' }, true)).toMatchObject({
      state: 'firstUpdate',
      showBand: false,
    });
  });

  it('keeps the prior paragraph and shows the updating note while updating', () => {
    expect(projectTldrView(FAILED_WITH_PRIOR, true)).toEqual({
      state: 'updating',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: 'updating',
      statusLabel: 'Updating TLDR…',
      showBand: true,
    });
  });

  it('keeps the prior paragraph and shows the failure note after a failed attempt', () => {
    expect(projectTldrView(FAILED_WITH_PRIOR, false)).toEqual({
      state: 'failedPrior',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: 'failed',
      statusLabel: "Couldn't update TLDR",
      showBand: true,
    });
  });

  it('uses the exact settled copy with a straight apostrophe and ellipsis', () => {
    expect(projectTldrView(null, true).statusLabel).toBe('Updating TLDR…');
    expect(projectTldrView(FAILED_WITH_PRIOR, false).statusLabel).toBe("Couldn't update TLDR");
    expect(projectTldrView(null, false).placeholder).toBe('No TL;DR yet.');
    expect(projectTldrView(READY, false).heading).toBe('TL;DR');
  });

  it('treats a blank stored paragraph as absent', () => {
    expect(projectTldrView({ paragraph: '   ', lastAttempt: 'succeeded' }, false).state).toBe(
      'missing',
    );
  });
});

describe('Project TLDR record parsing', () => {
  it('parses absent records as never written', () => {
    expect(parseProjectTldrRecord(undefined)).toBeNull();
    expect(parseProjectTldrRecord(null)).toBeNull();
  });

  it('parses stored records with a paragraph or no paragraph and an attempt outcome', () => {
    expect(
      parseProjectTldrRecord({ paragraph: `  ${PARAGRAPH}  `, lastAttempt: 'succeeded' }),
    ).toEqual({
      paragraph: PARAGRAPH,
      lastAttempt: 'succeeded',
    });
    expect(parseProjectTldrRecord({ paragraph: null, lastAttempt: 'failed' })).toEqual({
      paragraph: null,
      lastAttempt: 'failed',
    });
    expect(parseProjectTldrRecord({ paragraph: '   ', lastAttempt: 'failed' })).toEqual({
      paragraph: null,
      lastAttempt: 'failed',
    });
  });

  it('rejects malformed records', () => {
    for (const value of [
      'text',
      7,
      [],
      {},
      { paragraph: 'Hello' },
      { paragraph: 7, lastAttempt: 'succeeded' },
      { paragraph: null, lastAttempt: 'cancelled' },
    ]) {
      expect(parseProjectTldrRecord(value)).toBeUndefined();
    }
  });
});

function words(count: number): string {
  return Array.from({ length: count }, (_value, index) => `word${String(index + 1)}`).join(' ');
}

describe('Project TLDR paragraph validator', () => {
  it('accepts a trimmed plain present-tense paragraph in the target range and at the 40-word maximum', () => {
    const target = 'The ledger sync ships payout reconciliation for live Stripe payouts this week.';
    expect(validateProjectTldrParagraph(`  ${target}  `)).toBe(target);
    expect(validateProjectTldrParagraph(words(25))).toBe(words(25));
    expect(validateProjectTldrParagraph(words(35))).toBe(words(35));
    expect(validateProjectTldrParagraph(words(40))).toBe(words(40));
  });

  it('accepts plain prose with internal dashes or colons and rejects actual labels and markdown blocks', () => {
    for (const prose of [
      'Ledger sync ships payouts — review pending.',
      'Ledger sync ships payouts - review pending.',
      'Ledger sync ships payouts: review pending.',
      'Payout reconciliation — the ledger sync ships this week.',
    ]) {
      expect(validateProjectTldrParagraph(prose)).toBe(prose);
    }
    for (const labelled of [
      'TL;DR: The ledger sync ships payout reconciliation this week.',
      'Summary: The ledger sync ships payout reconciliation this week.',
      'Project TLDR: The ledger sync ships payout reconciliation this week.',
      'Summary - The ledger sync ships payout reconciliation this week.',
    ]) {
      expect(validateProjectTldrParagraph(labelled)).toBeNull();
    }
  });

  it('rejects 41 words, empty results and non-strings', () => {
    expect(validateProjectTldrParagraph(words(41))).toBeNull();
    expect(validateProjectTldrParagraph('')).toBeNull();
    expect(validateProjectTldrParagraph('   \n\t ')).toBeNull();
    expect(validateProjectTldrParagraph('...')).toBeNull();
    for (const value of [null, undefined, 7, ['word'], { text: 'word' }]) {
      expect(validateProjectTldrParagraph(value)).toBeNull();
    }
  });

  it('rejects multiline, labelled and markdown-block results', () => {
    for (const value of [
      'First paragraph line.\nSecond line.',
      'First paragraph line.\r\nSecond line.',
      'TL;DR: The ledger sync ships payout reconciliation this week.',
      'Project TLDR: The ledger sync ships payout reconciliation this week.',
      'Summary - The ledger sync ships payout reconciliation this week.',
      '# The ledger sync ships payout reconciliation this week.',
      '> The ledger sync ships payout reconciliation this week.',
      '- The ledger sync ships payout reconciliation this week.',
      '* The ledger sync ships payout reconciliation this week.',
      '1. The ledger sync ships payout reconciliation this week.',
      '```text\nThe ledger sync ships payout reconciliation this week.\n```',
      '**TL;DR:** The ledger sync ships payout reconciliation this week.',
    ]) {
      expect(validateProjectTldrParagraph(value)).toBeNull();
    }
  });
});

describe('Project TLDR coordinator state machine', () => {
  it('starts a writer when idle and normalizes an optional brief', () => {
    const idle = idleProjectTldrCoordinatorState(null);
    expect(idle.active).toBeNull();
    expect(idle.queued).toBeNull();

    const started = requestProjectTldrRefresh(idle, '  Ready for review  ');
    expect(started.started).toEqual({ token: 1, brief: 'Ready for review' });
    expect(started.state.active).toEqual(started.started);
    expect(started.state.queued).toBeNull();
    expect(started.recordChanged).toBe(false);
  });

  it('keeps one active writer plus one queued follow-up and coalesces into the queued slot without growing it', () => {
    const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(null), 'first');
    const queued = requestProjectTldrRefresh(started.state, 'second');
    expect(queued.started).toBeNull();
    expect(queued.state.active).toEqual({ token: 1, brief: 'first' });
    expect(queued.state.queued).toEqual({ brief: 'second' });

    const coalesced = requestProjectTldrRefresh(queued.state, 'third');
    expect(coalesced.started).toBeNull();
    expect(coalesced.state.active).toEqual({ token: 1, brief: 'first' });
    expect(coalesced.state.queued).toEqual({ brief: 'third' });
    expect('queue' in coalesced.state).toBe(false);
  });

  it('stores a successful paragraph and clears a previous failure', () => {
    const prior: ProjectTldrRecord = { paragraph: 'Old paragraph.', lastAttempt: 'failed' };
    const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(prior), 'new state');
    const settled = settleProjectTldrWriter(started.state, {
      token: 1,
      outcome: 'succeeded',
      paragraph: 'New paragraph.',
    });
    expect(settled.recordChanged).toBe(true);
    expect(settled.state.record).toEqual({ paragraph: 'New paragraph.', lastAttempt: 'succeeded' });
    expect(settled.state.active).toBeNull();
    expect(settled.state.queued).toBeNull();
    expect(settled.started).toBeNull();
  });

  it('preserves the last good paragraph on failure and marks the attempt failed', () => {
    const prior: ProjectTldrRecord = { paragraph: 'Old paragraph.', lastAttempt: 'succeeded' };
    const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(prior), null);
    const settled = settleProjectTldrWriter(started.state, { token: 1, outcome: 'failed' });
    expect(settled.recordChanged).toBe(true);
    expect(settled.state.record).toEqual({ paragraph: 'Old paragraph.', lastAttempt: 'failed' });
    expect(settled.state.active).toBeNull();
    expect(settled.state.queued).toBeNull();

    const firstFailure = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(null), null);
    const failedFirst = settleProjectTldrWriter(firstFailure.state, {
      token: 1,
      outcome: 'failed',
    });
    expect(failedFirst.state.record).toEqual({ paragraph: null, lastAttempt: 'failed' });
  });

  it('clears the active writer and promotes a queued follow-up after both success and failure', () => {
    for (const outcome of ['succeeded', 'failed'] as const) {
      const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(null), 'first');
      const queued = requestProjectTldrRefresh(started.state, 'second');
      const settled = settleProjectTldrWriter(
        queued.state,
        outcome === 'succeeded'
          ? { token: 1, outcome, paragraph: 'First result.' }
          : { token: 1, outcome },
      );
      expect(settled.started).toEqual({ token: 2, brief: 'second' });
      expect(settled.state.active).toEqual({ token: 2, brief: 'second' });
      expect(settled.state.queued).toBeNull();
      expect(settled.state.record?.lastAttempt).toBe(outcome);
    }
  });

  it('ignores stale writer completions after cancellation or promotion', () => {
    const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(null), 'first');
    const cancelled = cancelProjectTldr(started.state);
    expect(cancelled.active).toBeNull();
    expect(cancelled.queued).toBeNull();
    expect(cancelled.record).toEqual(started.state.record);

    const stale = settleProjectTldrWriter(cancelled, {
      token: 1,
      outcome: 'succeeded',
      paragraph: 'Should not land.',
    });
    expect(stale.recordChanged).toBe(false);
    expect(stale.state.record).toEqual(started.state.record);
  });

  it('cancels active and queued state without writing text or failure', () => {
    const prior: ProjectTldrRecord = { paragraph: 'Old paragraph.', lastAttempt: 'succeeded' };
    const started = requestProjectTldrRefresh(idleProjectTldrCoordinatorState(prior), 'first');
    const queued = requestProjectTldrRefresh(started.state, 'second');
    const cancelled = cancelProjectTldr(queued.state);
    expect(cancelled.active).toBeNull();
    expect(cancelled.queued).toBeNull();
    expect(cancelled.record).toEqual(prior);
    expect(cancelled.record).toBe(prior);
  });
});

describe('Project TLDR turn trigger policy', () => {
  it('requests one refresh for a material-change mark with a normalized brief when a good TLDR exists', () => {
    expect(
      projectTldrRefreshRequestForTurn(READY, { materialChange: true, brief: '  New blocker  ' }),
    ).toEqual({ brief: 'New blocker' });
    expect(projectTldrRefreshRequestForTurn(READY, { materialChange: true })).toEqual({
      brief: null,
    });
  });

  it('does not request a refresh for a plain turn when a good TLDR exists', () => {
    expect(projectTldrRefreshRequestForTurn(READY, { materialChange: false })).toBeNull();
    expect(
      projectTldrRefreshRequestForTurn(READY, { materialChange: false, brief: 'ignored' }),
    ).toBeNull();
  });

  it('requests a retry on a plain turn when the stored TLDR is missing or its last attempt failed', () => {
    for (const record of [
      null,
      undefined,
      { paragraph: null, lastAttempt: 'failed' } as ProjectTldrRecord,
      { paragraph: null, lastAttempt: 'succeeded' } as ProjectTldrRecord,
      { paragraph: '   ', lastAttempt: 'succeeded' } as ProjectTldrRecord,
      FAILED_WITH_PRIOR,
    ]) {
      expect(projectTldrRefreshRequestForTurn(record, { materialChange: false })).toEqual({
        brief: null,
      });
    }
  });

  it('produces only one refresh request when material change and a retry condition both apply', () => {
    expect(
      projectTldrRefreshRequestForTurn(null, { materialChange: true, brief: '  Shipped  ' }),
    ).toEqual({ brief: 'Shipped' });
    expect(projectTldrRefreshRequestForTurn(FAILED_WITH_PRIOR, { materialChange: true })).toEqual({
      brief: null,
    });
  });
});

describe('Project TLDR writer prompt', () => {
  it('grounds the writer in Project state, existing TLDR, brief and repository PR status', () => {
    const prompt = buildProjectTldrWriterPrompt({
      projectName: 'Payout reconciliation',
      directory: '/work/payout',
      branch: 'feat/teal-kyoto-otter',
      note: 'Remember the freeze window.',
      existingTldr: PARAGRAPH,
      brief: 'Ledger diff is now blocking review.',
      repos: {
        projectId: 'p_one',
        branch: 'feat/teal-kyoto-otter',
        directory: '/work/payout',
        pullRequestsUnavailable: false,
        repos: [
          {
            name: 'stripe_tax',
            relativePath: 'stripe_tax',
            conflict: false,
            pullRequests: [
              {
                number: 12,
                title: 'Reconcile payouts',
                draft: true,
                state: 'open',
                url: 'https://github.com/acme/stripe_tax/pull/12',
                headRefName: 'feat/teal-kyoto-otter',
                baseRefName: 'main',
                updatedAt: '2025-01-02T00:00:00.000Z',
              },
            ],
          },
          {
            name: 'ledger',
            relativePath: 'ledger',
            conflict: true,
            pullRequests: [],
          },
        ],
      },
    });
    expect(prompt).toContain('Payout reconciliation');
    expect(prompt).toContain('/work/payout');
    expect(prompt).toContain('feat/teal-kyoto-otter');
    expect(prompt).toContain('Remember the freeze window.');
    expect(prompt).toContain(PARAGRAPH);
    expect(prompt).toContain('Ledger diff is now blocking review.');
    expect(prompt).toContain('stripe_tax');
    expect(prompt).toContain('#12');
    expect(prompt).toContain('draft');
    expect(prompt).toContain('ledger');
    expect(prompt).toContain('conflict');
    expect(prompt).toContain('25–35');
    expect(prompt).toContain('40');
    expect(prompt).toContain('present tense');
    expect(prompt).toContain('one plain');
    expect(prompt).toContain('no tools');
  });

  it('notes absent state and unavailable PR status without dropping the grounding fields', () => {
    const prompt = buildProjectTldrWriterPrompt({
      projectName: 'Empty Project',
      directory: null,
      branch: null,
      note: '',
      existingTldr: null,
      brief: null,
      repos: null,
    });
    expect(prompt).toContain('Empty Project');
    expect(prompt).toContain('No existing Project TLDR');
    expect(prompt).toContain('No material-change brief');
    expect(prompt).toContain('No Project Note');
    expect(prompt).toContain('unavailable');
  });
});

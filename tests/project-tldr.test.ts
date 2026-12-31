import { describe, expect, it } from 'vitest';

import { parseProjectTldrRecord, projectTldrView } from '../src/shared/project-tldr';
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

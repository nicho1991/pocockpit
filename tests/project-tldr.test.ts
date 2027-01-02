import { describe, expect, it } from 'vitest';

import {
  parseProjectTldrRecord,
  projectHasTldr,
  projectTldrView,
  validateProjectTldrParagraph,
} from '../src/shared/project-tldr';
import type { ProjectTldrRecord } from '../src/shared/project-tldr';

const PARAGRAPH =
  'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';

const READY: ProjectTldrRecord = {
  paragraph: PARAGRAPH,
};

describe('Project TLDR view projection', () => {
  it('shows the stored paragraph with no status when ready', () => {
    expect(projectTldrView(READY)).toEqual({
      state: 'ready',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      showBand: true,
    });
  });

  it('shows the missing placeholder when no TLDR has been written', () => {
    expect(projectTldrView(null)).toEqual({
      state: 'missing',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      showBand: true,
    });
    expect(projectTldrView(undefined)).toEqual({
      state: 'missing',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      showBand: true,
    });
  });

  it('uses the exact settled copy', () => {
    expect(projectTldrView(null).placeholder).toBe('No TL;DR yet.');
    expect(projectTldrView(READY).heading).toBe('TL;DR');
  });

  it('treats a blank stored paragraph as absent', () => {
    expect(projectTldrView({ paragraph: '   ' }).state).toBe('missing');
  });
});

describe('Project TLDR presence', () => {
  it('prefers an explicit hasTldr boolean over any stored TLDR record', () => {
    expect(projectHasTldr({ hasTldr: true })).toBe(true);
    expect(projectHasTldr({ hasTldr: false, tldr: READY })).toBe(false);
    expect(projectHasTldr({ hasTldr: true, tldr: { paragraph: null } })).toBe(true);
  });

  it('derives presence from the stored TLDR paragraph when hasTldr is absent', () => {
    expect(projectHasTldr({ tldr: READY })).toBe(true);
    expect(projectHasTldr({ tldr: { paragraph: null } })).toBe(false);
    expect(projectHasTldr({ tldr: { paragraph: '   ' } })).toBe(false);
    expect(projectHasTldr({})).toBe(false);
  });
});

describe('Project TLDR record parsing', () => {
  it('parses absent records as never written', () => {
    expect(parseProjectTldrRecord(undefined)).toBeNull();
    expect(parseProjectTldrRecord(null)).toBeNull();
  });

  it('parses the stored paragraph record', () => {
    expect(parseProjectTldrRecord({ paragraph: `  ${PARAGRAPH}  ` })).toEqual({
      paragraph: PARAGRAPH,
    });
    expect(parseProjectTldrRecord({ paragraph: null })).toEqual({ paragraph: null });
    expect(parseProjectTldrRecord({ paragraph: '   ' })).toEqual({ paragraph: null });
  });

  it('loads the old stored shape and ignores its lastAttempt field', () => {
    expect(
      parseProjectTldrRecord({ paragraph: `  ${PARAGRAPH}  `, lastAttempt: 'succeeded' }),
    ).toEqual({ paragraph: PARAGRAPH });
    expect(parseProjectTldrRecord({ paragraph: null, lastAttempt: 'failed' })).toEqual({
      paragraph: null,
    });
    expect(parseProjectTldrRecord({ paragraph: 'Legacy text.', lastAttempt: 'failed' })).toEqual({
      paragraph: 'Legacy text.',
    });
  });

  it('rejects malformed records', () => {
    for (const value of [
      'text',
      7,
      [],
      { paragraph: 7 },
      { paragraph: 7, lastAttempt: 'failed' },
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

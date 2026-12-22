import { describe, expect, it } from 'vitest';

import {
  SESSION_TITLE_MAX_LENGTH,
  checkSessionName,
  deriveSessionTitle,
  normalizeSessionName,
} from '../src/shared/session';

describe('checkSessionName', () => {
  it('classifies empty, over-limit, and valid names', () => {
    expect(checkSessionName('  \t\n ')).toEqual({ status: 'empty' });
    expect(checkSessionName('a'.repeat(SESSION_TITLE_MAX_LENGTH + 1))).toEqual({
      status: 'too-long',
    });
    expect(checkSessionName('  Fix\n sidebar  ')).toEqual({ status: 'valid', name: 'Fix sidebar' });
  });
});

describe('normalizeSessionName', () => {
  it('trims and collapses internal whitespace', () => {
    expect(normalizeSessionName('  Fix\n  the   sidebar  ')).toBe('Fix the sidebar');
  });

  it('rejects an empty name', () => {
    expect(normalizeSessionName('')).toBeNull();
  });

  it('rejects a whitespace-only name', () => {
    expect(normalizeSessionName('  \t\n ')).toBeNull();
  });

  it('rejects a name longer than the title limit', () => {
    expect(normalizeSessionName('a'.repeat(SESSION_TITLE_MAX_LENGTH + 1))).toBeNull();
  });

  it('accepts a name exactly at the title limit', () => {
    const name = 'c'.repeat(SESSION_TITLE_MAX_LENGTH);

    expect(normalizeSessionName(`  ${name}  `)).toBe(name);
  });
});

describe('deriveSessionTitle', () => {
  it('uses the pi session name when present', () => {
    expect(deriveSessionTitle({ name: 'Fix sidebar scroll jitter', firstMessage: 'hello' })).toBe(
      'Fix sidebar scroll jitter',
    );
  });

  it('trims and collapses whitespace in a session name', () => {
    expect(deriveSessionTitle({ name: '  Fix\n  the   sidebar  ', firstMessage: 'hello' })).toBe(
      'Fix the sidebar',
    );
  });

  it('truncates a long pi session name with an ellipsis', () => {
    const longName = 'd'.repeat(120);
    const title = deriveSessionTitle({ name: longName, firstMessage: 'short' });

    expect(title).toHaveLength(SESSION_TITLE_MAX_LENGTH);
    expect(title.endsWith('…')).toBe(true);
    expect(title.slice(0, -1)).toBe('d'.repeat(SESSION_TITLE_MAX_LENGTH - 1));
  });

  it('falls back to the first message when the name is blank', () => {
    expect(deriveSessionTitle({ name: '   ', firstMessage: 'Explain the catalog seam' })).toBe(
      'Explain the catalog seam',
    );
  });

  it('truncates a long first message with an ellipsis', () => {
    const longMessage = 'a'.repeat(120);
    const title = deriveSessionTitle({ firstMessage: longMessage });

    expect(title).toHaveLength(SESSION_TITLE_MAX_LENGTH);
    expect(title.endsWith('…')).toBe(true);
    expect(title.slice(0, -1)).toBe('a'.repeat(SESSION_TITLE_MAX_LENGTH - 1));
  });

  it('keeps a first message at the length limit intact', () => {
    const message = 'b'.repeat(SESSION_TITLE_MAX_LENGTH);

    expect(deriveSessionTitle({ firstMessage: message })).toBe(message);
  });

  it('collapses newlines in the first message before truncating', () => {
    expect(deriveSessionTitle({ firstMessage: 'first line\nsecond line' })).toBe(
      'first line second line',
    );
  });

  it('uses a safe fallback when neither name nor first message is usable', () => {
    const fallback = 'Untitled session';
    expect(deriveSessionTitle({})).toBe(fallback);
    expect(deriveSessionTitle({ name: '', firstMessage: '' })).toBe(fallback);
    expect(deriveSessionTitle({ firstMessage: '   ' })).toBe(fallback);
    expect(deriveSessionTitle({ firstMessage: '(no messages)' })).toBe(fallback);
  });
});

import { describe, expect, it } from 'vitest';

import {
  isClipboardText,
  isPositiveInteger,
  isTerminalInput,
  isTerminalOutput,
  parseRuntimeState,
  parseTerminalSize,
  parseWindowState,
} from '../src/shared/bridge';

describe('string payload validators', () => {
  it('accepts only non-empty strings as terminal input', () => {
    expect(isTerminalInput('ls\n')).toBe(true);
    expect(isTerminalInput('')).toBe(false);
    expect(isTerminalInput(null)).toBe(false);
    expect(isTerminalInput(42)).toBe(false);
    expect(isTerminalInput({ data: 'ls' })).toBe(false);
  });

  it('accepts empty strings as terminal output', () => {
    expect(isTerminalOutput('')).toBe(true);
    expect(isTerminalOutput('prompt')).toBe(true);
    expect(isTerminalOutput(null)).toBe(false);
    expect(isTerminalOutput(['prompt'])).toBe(false);
  });

  it('accepts any string as clipboard text', () => {
    expect(isClipboardText('')).toBe(true);
    expect(isClipboardText('copied')).toBe(true);
    expect(isClipboardText(1)).toBe(false);
    expect(isClipboardText(undefined)).toBe(false);
  });
});

describe('isPositiveInteger', () => {
  it('accepts positive integers only', () => {
    expect(isPositiveInteger(1)).toBe(true);
    expect(isPositiveInteger(0)).toBe(false);
    expect(isPositiveInteger(-1)).toBe(false);
    expect(isPositiveInteger(1.5)).toBe(false);
    expect(isPositiveInteger('1')).toBe(false);
    expect(isPositiveInteger(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('parseTerminalSize', () => {
  it('returns a size for positive integer cols and rows', () => {
    expect(parseTerminalSize({ cols: 120, rows: 40 })).toEqual({ cols: 120, rows: 40 });
  });

  it('ignores unrelated fields', () => {
    expect(parseTerminalSize({ cols: 80, rows: 24, extra: true })).toEqual({ cols: 80, rows: 24 });
  });

  it('rejects malformed sizes', () => {
    const invalid = [
      null,
      undefined,
      'size',
      80,
      [],
      {},
      { cols: 0, rows: 24 },
      { cols: 80, rows: -1 },
      { cols: 80.5, rows: 24 },
      { cols: '80', rows: 24 },
    ];

    for (const value of invalid) {
      expect(parseTerminalSize(value)).toBeNull();
    }
  });
});

describe('parseWindowState', () => {
  it('returns the maximized and minimized booleans', () => {
    expect(parseWindowState({ maximized: true, minimized: false })).toEqual({
      maximized: true,
      minimized: false,
    });
  });

  it('rejects non-boolean or missing flags', () => {
    for (const value of [
      null,
      undefined,
      'maximized',
      {},
      { maximized: true },
      { maximized: true, minimized: 'no' },
      { maximized: 1, minimized: 0 },
    ]) {
      expect(parseWindowState(value)).toBeNull();
    }
  });
});

describe('parseRuntimeState', () => {
  it('accepts an ended state', () => {
    expect(parseRuntimeState({ status: 'ended' })).toEqual({ status: 'ended' });
  });

  it('accepts a crashed state with a non-empty message', () => {
    expect(parseRuntimeState({ status: 'crashed', message: 'pi exited with code 1' })).toEqual({
      status: 'crashed',
      message: 'pi exited with code 1',
    });
  });

  it('rejects crashed states without a message and unknown statuses', () => {
    for (const value of [
      null,
      undefined,
      'ended',
      [],
      {},
      { status: 'running' },
      { status: 'crashed' },
      { status: 'crashed', message: '' },
      { status: 'crashed', message: 7 },
    ]) {
      expect(parseRuntimeState(value)).toBeNull();
    }
  });
});

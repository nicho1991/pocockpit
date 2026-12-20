import { describe, expect, it } from 'vitest';

import {
  WINDOW_DEFAULTS,
  clampWindowGeometry,
  parseWindowGeometry,
  resolveWindowGeometry,
} from '../src/main/window-geometry';

describe('parseWindowGeometry', () => {
  it('keeps width, height and an integer position', () => {
    expect(parseWindowGeometry({ width: 900, height: 600, x: 10, y: -20 })).toEqual({
      width: 900,
      height: 600,
      x: 10,
      y: -20,
    });
  });

  it('drops a partial or non-integer position', () => {
    expect(parseWindowGeometry({ width: 900, height: 600, x: 10 })).toEqual({
      width: 900,
      height: 600,
    });
    expect(parseWindowGeometry({ width: 900, height: 600, x: 10, y: 1.5 })).toEqual({
      width: 900,
      height: 600,
    });
    expect(parseWindowGeometry({ width: 900, height: 600, x: '10', y: 20 })).toEqual({
      width: 900,
      height: 600,
    });
  });

  it('rejects values that are not objects', () => {
    for (const value of [null, undefined, [], 'window', 42, true]) {
      expect(parseWindowGeometry(value)).toBeNull();
    }
  });

  it('rejects missing, zero, negative, fractional or non-numeric sizes', () => {
    const invalid = [
      {},
      { width: 800 },
      { height: 600 },
      { width: 0, height: 600 },
      { width: 800, height: -1 },
      { width: 800.5, height: 600 },
      { width: '800', height: 600 },
      { width: Number.NaN, height: 600 },
    ];

    for (const value of invalid) {
      expect(parseWindowGeometry(value)).toBeNull();
    }
  });

  it('strips unrelated keys from the parsed geometry', () => {
    expect(parseWindowGeometry({ width: 800, height: 600, extra: 'ignored' })).toEqual({
      width: 800,
      height: 600,
    });
  });
});

describe('clampWindowGeometry', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1080 };

  it('keeps geometry that already fits the work area', () => {
    expect(clampWindowGeometry({ width: 1000, height: 700 }, workArea)).toEqual({
      width: 1000,
      height: 700,
    });
  });

  it('clamps sizes to the minimum window size', () => {
    expect(clampWindowGeometry({ width: 100, height: 100 }, workArea)).toEqual({
      width: WINDOW_DEFAULTS.minWidth,
      height: WINDOW_DEFAULTS.minHeight,
    });
  });

  it('clamps sizes down to a work area smaller than the window defaults', () => {
    expect(
      clampWindowGeometry({ width: 1600, height: 1200 }, { x: 0, y: 0, width: 500, height: 300 }),
    ).toEqual({ width: 500, height: 300 });
  });

  it('clamps a positioned window inside the work area', () => {
    expect(clampWindowGeometry({ width: 800, height: 600, x: 1900, y: 1070 }, workArea)).toEqual({
      width: 800,
      height: 600,
      x: 1120,
      y: 480,
    });
  });

  it('respects a work area offset', () => {
    const offsetWorkArea = { x: 100, y: 50, width: 1000, height: 800 };
    expect(clampWindowGeometry({ width: 800, height: 600, x: 0, y: 0 }, offsetWorkArea)).toEqual({
      width: 800,
      height: 600,
      x: 100,
      y: 50,
    });
  });

  it('returns no position when the geometry has none', () => {
    const clamped = clampWindowGeometry({ width: 100, height: 100 }, workArea);

    expect(clamped).toEqual({ width: WINDOW_DEFAULTS.minWidth, height: WINDOW_DEFAULTS.minHeight });
    expect('x' in clamped).toBe(false);
    expect('y' in clamped).toBe(false);
  });
});

describe('resolveWindowGeometry', () => {
  it('falls back to the default size when no geometry was saved', () => {
    expect(resolveWindowGeometry(null, { x: 0, y: 0, width: 1920, height: 1080 })).toEqual({
      width: WINDOW_DEFAULTS.width,
      height: WINDOW_DEFAULTS.height,
    });
  });

  it('clamps a saved geometry to the current work area', () => {
    expect(
      resolveWindowGeometry(
        { width: 4000, height: 3000, x: 5000, y: 5000 },
        { x: 0, y: 0, width: 1280, height: 720 },
      ),
    ).toEqual({ width: 1280, height: 720, x: 0, y: 0 });
  });
});

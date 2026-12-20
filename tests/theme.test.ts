import { describe, expect, it } from 'vitest';

import {
  DEFAULT_THEME_MODE,
  cssVariablesFor,
  isThemeMode,
  paletteFor,
  parseThemeMode,
  resolveThemeMode,
} from '../src/shared/theme';
import type { ThemeMode } from '../src/shared/theme';

const THEME_MODES: readonly ThemeMode[] = ['dark', 'light'];

describe('theme mode helpers', () => {
  it('defaults to dark', () => {
    expect(DEFAULT_THEME_MODE).toBe('dark');
  });

  it('recognises only light and dark', () => {
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('dark')).toBe(true);
    for (const value of ['Dark', 'system', '', null, undefined, 0, true]) {
      expect(isThemeMode(value)).toBe(false);
    }
  });

  it('parses theme modes and returns null otherwise', () => {
    expect(parseThemeMode('light')).toBe('light');
    expect(parseThemeMode('dark')).toBe('dark');
    expect(parseThemeMode('auto')).toBeNull();
    expect(parseThemeMode(undefined)).toBeNull();
  });

  it('resolves the Electron dark-colour flag with a dark fallback', () => {
    expect(resolveThemeMode(false)).toBe('light');
    expect(resolveThemeMode(true)).toBe('dark');
    expect(resolveThemeMode(undefined)).toBe('dark');
  });
});

describe('theme palettes', () => {
  it('returns a stable palette per mode', () => {
    expect(paletteFor('dark')).toBe(paletteFor('dark'));
    expect(paletteFor('light')).toBe(paletteFor('light'));
    expect(paletteFor('dark')).not.toBe(paletteFor('light'));
  });

  it('defines every terminal and chrome colour for both modes', () => {
    for (const mode of THEME_MODES) {
      const palette = paletteFor(mode);
      for (const [name, value] of Object.entries(palette.terminal)) {
        expect(value, `${mode} terminal.${name}`).toMatch(/^(#|rgba\()/);
      }
      for (const [name, value] of Object.entries(palette.chrome)) {
        expect(value, `${mode} chrome.${name}`).toMatch(/^(#|rgba\()/);
      }
      expect(palette.terminal.background).toBe(palette.chrome.appBackground);
    }
  });

  it('uses distinct terminal backgrounds for dark and light', () => {
    expect(paletteFor('dark').terminal.background).not.toBe(
      paletteFor('light').terminal.background,
    );
    expect(paletteFor('dark').terminal.foreground).not.toBe(
      paletteFor('light').terminal.foreground,
    );
  });
});

describe('cssVariablesFor', () => {
  it('maps every chrome colour to a CSS custom property', () => {
    for (const mode of THEME_MODES) {
      const { chrome } = paletteFor(mode);
      const variables = cssVariablesFor(mode);

      expect(variables).toEqual({
        '--app-bg': chrome.appBackground,
        '--titlebar-bg': chrome.titlebarBackground,
        '--titlebar-border': chrome.titlebarBorder,
        '--titlebar-fg': chrome.titlebarForeground,
        '--titlebar-muted': chrome.titlebarMuted,
        '--titlebar-hover': chrome.titlebarHover,
        '--titlebar-active': chrome.titlebarActive,
        '--close-hover': chrome.closeHover,
        '--close-active': chrome.closeActive,
        '--focus-ring': chrome.focusRing,
      });
    }
  });
});

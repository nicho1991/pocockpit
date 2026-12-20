export type ThemeMode = 'light' | 'dark';

export const DEFAULT_THEME_MODE: ThemeMode = 'dark';

export interface TerminalPalette {
  readonly background: string;
  readonly foreground: string;
  readonly cursor: string;
  readonly cursorAccent: string;
  readonly selectionBackground: string;
  readonly black: string;
  readonly red: string;
  readonly green: string;
  readonly yellow: string;
  readonly blue: string;
  readonly magenta: string;
  readonly cyan: string;
  readonly white: string;
  readonly brightBlack: string;
  readonly brightRed: string;
  readonly brightGreen: string;
  readonly brightYellow: string;
  readonly brightBlue: string;
  readonly brightMagenta: string;
  readonly brightCyan: string;
  readonly brightWhite: string;
}

export interface ChromePalette {
  readonly appBackground: string;
  readonly titlebarBackground: string;
  readonly titlebarBorder: string;
  readonly titlebarForeground: string;
  readonly titlebarMuted: string;
  readonly titlebarHover: string;
  readonly titlebarActive: string;
  readonly closeHover: string;
  readonly closeActive: string;
  readonly focusRing: string;
}

export interface ThemePalette {
  readonly terminal: TerminalPalette;
  readonly chrome: ChromePalette;
}

const DARK_PALETTE: ThemePalette = {
  terminal: {
    background: '#12141a',
    foreground: '#e6e9ef',
    cursor: '#e6e9ef',
    cursorAccent: '#12141a',
    selectionBackground: 'rgba(61, 174, 233, 0.3)',
    black: '#1b1f27',
    red: '#e06c75',
    green: '#98c379',
    yellow: '#e5c07b',
    blue: '#61afef',
    magenta: '#c678dd',
    cyan: '#56b6c2',
    white: '#c9ced8',
    brightBlack: '#5c6370',
    brightRed: '#ff7b86',
    brightGreen: '#b4e08f',
    brightYellow: '#f2d28d',
    brightBlue: '#82c7ff',
    brightMagenta: '#e29af0',
    brightCyan: '#7adbe6',
    brightWhite: '#ffffff',
  },
  chrome: {
    appBackground: '#12141a',
    titlebarBackground: '#181b22',
    titlebarBorder: '#2a2f3a',
    titlebarForeground: '#e6e9ef',
    titlebarMuted: '#c9ced8',
    titlebarHover: 'rgba(255, 255, 255, 0.09)',
    titlebarActive: 'rgba(255, 255, 255, 0.16)',
    closeHover: '#d1363c',
    closeActive: '#b02a30',
    focusRing: '#3daee9',
  },
};

const LIGHT_PALETTE: ThemePalette = {
  terminal: {
    background: '#f6f7f9',
    foreground: '#1d232c',
    cursor: '#1d232c',
    cursorAccent: '#f6f7f9',
    selectionBackground: 'rgba(29, 95, 168, 0.24)',
    black: '#1d232c',
    red: '#b3261e',
    green: '#2e7d32',
    yellow: '#8a6100',
    blue: '#1d5fa8',
    magenta: '#8e3fa8',
    cyan: '#0e7490',
    white: '#d7dce4',
    brightBlack: '#6b7380',
    brightRed: '#d94a3a',
    brightGreen: '#3c9140',
    brightYellow: '#a47600',
    brightBlue: '#2f78c4',
    brightMagenta: '#a855c2',
    brightCyan: '#1490ad',
    brightWhite: '#ffffff',
  },
  chrome: {
    appBackground: '#f6f7f9',
    titlebarBackground: '#e9ecf1',
    titlebarBorder: '#c7ccd6',
    titlebarForeground: '#1d232c',
    titlebarMuted: '#454d5a',
    titlebarHover: 'rgba(0, 0, 0, 0.07)',
    titlebarActive: 'rgba(0, 0, 0, 0.13)',
    closeHover: '#d1363c',
    closeActive: '#b02a30',
    focusRing: '#1d74b8',
  },
};

const THEME_PALETTES: Record<ThemeMode, ThemePalette> = {
  dark: DARK_PALETTE,
  light: LIGHT_PALETTE,
};

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark';
}

export function parseThemeMode(value: unknown): ThemeMode | null {
  return isThemeMode(value) ? value : null;
}

// Electron reports shouldUseDarkColors as a boolean; treat anything but false as dark.
export function resolveThemeMode(shouldUseDarkColors: boolean | undefined): ThemeMode {
  return shouldUseDarkColors === false ? 'light' : 'dark';
}

export function paletteFor(mode: ThemeMode): ThemePalette {
  return THEME_PALETTES[mode];
}

export function cssVariablesFor(mode: ThemeMode): Record<string, string> {
  const { chrome } = paletteFor(mode);
  return {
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
  };
}

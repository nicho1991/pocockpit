import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { cssVariablesFor, paletteFor } from '../src/shared/theme';
import type { ThemeMode } from '../src/shared/theme';

interface CssBlock {
  readonly prelude: string;
  readonly body: string;
}

interface CssPaletteVariables {
  readonly dark: Readonly<Record<string, string>>;
  readonly light: Readonly<Record<string, string>>;
}

const THEME_MODES: readonly ThemeMode[] = ['dark', 'light'];
const STYLE_PATH = path.resolve(__dirname, '..', 'src/renderer/style.css');

function readStyleCss(): string {
  return readFileSync(STYLE_PATH, 'utf8');
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function matchingBrace(source: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error(`Unbalanced CSS block starting at index ${String(openIndex)}`);
}

function parseBlocks(source: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let preludeStart = 0;
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '{') {
      const closeIndex = matchingBrace(source, index);
      blocks.push({
        prelude: source.slice(preludeStart, index).trim(),
        body: source.slice(index + 1, closeIndex),
      });
      index = closeIndex + 1;
      preludeStart = index;
      continue;
    }
    if (char === ';') preludeStart = index + 1;
    index += 1;
  }
  return blocks;
}

function parseDeclarations(body: string): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const declaration of body.split(';')) {
    const colonIndex = declaration.indexOf(':');
    if (colonIndex === -1) continue;
    const name = declaration.slice(0, colonIndex).trim();
    if (!name.startsWith('--')) continue;
    variables[name] = declaration.slice(colonIndex + 1).trim();
  }
  return variables;
}

function parseCssPalettes(css: string): CssPaletteVariables {
  const blocks = parseBlocks(stripComments(css));
  const darkBlock = blocks.find((block) => block.prelude === ':root');
  const lightMediaBlock = blocks.find(
    (block) =>
      block.prelude.startsWith('@media') && block.prelude.includes('prefers-color-scheme: light'),
  );
  if (!darkBlock) throw new Error('Missing top-level :root block in style.css');
  if (!lightMediaBlock) throw new Error('Missing light @media block in style.css');
  const lightBlock = parseBlocks(lightMediaBlock.body).find((block) => block.prelude === ':root');
  if (!lightBlock) throw new Error('Missing :root block inside light @media block in style.css');
  return {
    dark: parseDeclarations(darkBlock.body),
    light: parseDeclarations(lightBlock.body),
  };
}

function normalizeColour(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function findPaletteDrift(palettes: CssPaletteVariables): string[] {
  const drift: string[] = [];
  for (const mode of THEME_MODES) {
    const declared = palettes[mode];
    for (const [name, expected] of Object.entries(cssVariablesFor(mode))) {
      const actual = declared[name];
      if (actual === undefined) drift.push(`${mode} ${name} missing from style.css`);
      else if (normalizeColour(actual) !== normalizeColour(expected)) {
        drift.push(`${mode} ${name} is ${actual}, expected ${expected}`);
      }
    }
  }
  return drift;
}

describe('renderer CSS palette variables', () => {
  it('parses both the dark root block and the light media block', () => {
    const palettes = parseCssPalettes(readStyleCss());

    for (const mode of THEME_MODES) {
      const declared = palettes[mode];
      for (const name of Object.keys(cssVariablesFor(mode))) {
        expect(declared[name], `${mode} ${name}`).toBeTypeOf('string');
      }
    }
    expect(Object.keys(palettes.dark)).toContain('--titlebar-height');
    expect(Object.keys(palettes.light)).not.toContain('--titlebar-height');
  });

  it('matches the shared palette for both dark and light modes', () => {
    const palettes = parseCssPalettes(readStyleCss());

    expect(findPaletteDrift(palettes)).toEqual([]);
  });

  it('reports a diverging value and a missing variable', () => {
    const css = readStyleCss();
    const lightAppBg = paletteFor('light').chrome.appBackground;
    const darkFocusRing = paletteFor('dark').chrome.focusRing;
    const tampered = css
      .replace(`--app-bg: ${lightAppBg}`, '--app-bg: #000000')
      .replace(`--focus-ring: ${darkFocusRing};`, '');

    expect(tampered).not.toBe(css);
    const drift = findPaletteDrift(parseCssPalettes(tampered));
    expect(drift).toContainEqual(expect.stringContaining('light --app-bg'));
    expect(drift).toContainEqual(expect.stringContaining('dark --focus-ring missing'));
  });
});

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

interface GlossaryViolation {
  readonly file: string;
  readonly kind: string;
  readonly value: string;
  readonly terms: readonly string[];
}

interface RetiredViolation {
  readonly file: string;
  readonly line: number;
  readonly kind: string;
  readonly value: string;
  readonly retired: string;
  readonly replacement: string;
}

interface GlossaryResult {
  readonly missingTerms: readonly string[];
  readonly violations: readonly GlossaryViolation[];
  readonly retiredViolations: readonly RetiredViolation[];
  readonly staleExceptions: readonly string[];
  readonly scannedFiles: number;
}

interface GlossaryModule {
  checkGlossaryVocabulary(options?: {
    readonly rootDir?: string;
    readonly srcDir?: string;
    readonly glossaryPath?: string;
  }): GlossaryResult;
}

interface UnusedResult {
  readonly unused: readonly string[];
  readonly stale: readonly string[];
}

interface UnusedExportsModule {
  findUnusedExports(options?: {
    readonly rootDir?: string;
    readonly srcDir?: string;
    readonly allowlist?: ReadonlyMap<string, string>;
  }): UnusedResult;
}

interface InputLimitsModule {
  checkInputLimits(options?: { readonly rootDir?: string; readonly srcDir?: string }): {
    readonly violations: readonly string[];
    readonly constants: Readonly<Record<string, number>>;
    readonly rendererLimitCount: number;
    readonly schemaLimitCount: number;
  };
}

interface DuplicateBlock {
  readonly a: { readonly file: string; readonly line: number };
  readonly b: { readonly file: string; readonly line: number };
  readonly lineCount: number;
}

interface ExtensionDuplicationModule {
  findDuplicateBlocks(
    files: readonly { readonly path: string; readonly text: string }[],
    options?: { readonly minLines?: number },
  ): readonly DuplicateBlock[];
  checkExtensionDuplication(options?: { readonly rootDir?: string; readonly srcDir?: string }): {
    readonly duplicates: readonly DuplicateBlock[];
    readonly scannedFiles: readonly string[];
  };
}

interface SourceAssertionOccurrence {
  readonly file: string;
  readonly line: number;
  readonly subject: string;
  readonly matcher: string;
  readonly negated: boolean;
  readonly snippet: string;
}

interface PaletteViolation {
  readonly file: string;
  readonly line: number;
  readonly value: string;
  readonly normalized: string;
}

interface PrototypePaletteModule {
  normalizeColor(literal: string): string | null;
  checkPrototypePalette(options?: {
    readonly rootDir?: string;
    readonly prototypeDir?: string;
    readonly styleCssPath?: string;
  }): {
    readonly violations: readonly PaletteViolation[];
    readonly scannedFiles: number;
    readonly allowedColors: readonly string[];
  };
}

interface SourceAssertionsModule {
  findSourceSubstringAssertions(
    files: readonly { readonly path: string; readonly text: string }[],
  ): readonly SourceAssertionOccurrence[];
  compareOccurrencesToBaseline(
    occurrences: readonly SourceAssertionOccurrence[],
    baseline: {
      readonly version: number;
      readonly entries: Record<string, Record<string, number>>;
    },
  ): {
    readonly violations: readonly SourceAssertionOccurrence[];
    readonly stale: readonly { readonly file: string; readonly snippet: string }[];
  };
}

const rootDir = path.resolve(__dirname, '..');
const cleanups: (() => void)[] = [];
let glossary: GlossaryModule;
let unusedExports: UnusedExportsModule;
let inputLimits: InputLimitsModule;
let extensionDuplication: ExtensionDuplicationModule;
let sourceAssertions: SourceAssertionsModule;
let prototypePalette: PrototypePaletteModule;

beforeAll(async () => {
  glossary = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-glossary-vocabulary.mjs')).href
  )) as GlossaryModule;
  unusedExports = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-unused-exports.mjs')).href
  )) as UnusedExportsModule;
  inputLimits = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-input-limits.mjs')).href
  )) as InputLimitsModule;
  extensionDuplication = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-extension-duplication.mjs')).href
  )) as ExtensionDuplicationModule;
  sourceAssertions = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-test-source-assertions.mjs')).href
  )) as SourceAssertionsModule;
  prototypePalette = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-prototype-palette.mjs')).href
  )) as PrototypePaletteModule;
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function fixtureRoot(files: Readonly<Record<string, string>>, glossaryTerms: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'pocockpit-checks-'));
  cleanups.push(() => {
    rmSync(root, { recursive: true, force: true });
  });
  writeFileSync(
    path.join(root, 'GLOSSARY.md'),
    `**Term**\n_Avoid_: ${glossaryTerms}\n_Sanctioned exception_: approved copy.\n`,
  );
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(root, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

function checkGlossary(root: string): GlossaryResult {
  return glossary.checkGlossaryVocabulary({
    rootDir: root,
    srcDir: path.join(root, 'src'),
    glossaryPath: path.join(root, 'GLOSSARY.md'),
  });
}

function unusedIn(root: string): UnusedResult {
  return unusedExports.findUnusedExports({
    rootDir: root,
    srcDir: path.join(root, 'src'),
    allowlist: new Map<string, string>(),
  });
}

const APPROVED_PLAIN = `export const stale = unlinked
  ? 'Removes the stale Sandbox link. No container exists to stop. This cannot be undone.'
  : 'other';`;

function approvedTemplate(tail: string): string {
  return `export function detail(title: string): string {\n  return \`Removes the Sandbox link from \u201c\${title}\u201d${tail}\`;\n}`;
}

describe('glossary vocabulary check exemptions', () => {
  it('exempts the exact approved ticket #62 strings', () => {
    const root = fixtureRoot(
      {
        'src/shared/sandbox-terminate.ts': `${APPROVED_PLAIN}\n${approvedTemplate(
          '. No container exists to stop. This cannot be undone.',
        )}\n`,
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = checkGlossary(root);

    expect(result.violations).toEqual([]);
    expect(result.staleExceptions).toEqual([]);
    expect(result.missingTerms).toEqual([]);
  });

  it('flags a new template that reuses the approved head with a different tail', () => {
    const root = fixtureRoot(
      {
        'src/shared/sandbox-terminate.ts': `${APPROVED_PLAIN}\n${approvedTemplate(
          '. The next message names the Sandbox Attachment.',
        )}\n`,
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = checkGlossary(root);

    expect(result.violations.map((violation) => violation.kind)).toEqual(['template']);
    expect(result.violations[0]?.terms).toEqual(['sandbox link']);
    expect(result.staleExceptions).toEqual([
      'src/shared/sandbox-terminate.ts: Removes the Sandbox link from \u201c${}\u201d. No container exists to stop. This cannot be undone.',
    ]);
  });

  it('flags approved wording in any other file, identifier, or comment-free literal', () => {
    const root = fixtureRoot(
      {
        'src/shared/sandbox-terminate.ts': `${APPROVED_PLAIN}\n${approvedTemplate(
          '. No container exists to stop. This cannot be undone.',
        )}\n`,
        'src/main/other.ts': `export const label = 'Removes the stale Sandbox link.';\nexport const danglingSandbox = 1;\n`,
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = checkGlossary(root);

    expect(result.violations.map((violation) => violation.file)).toEqual([
      'src/main/other.ts',
      'src/main/other.ts',
    ]);
    expect(result.violations.flatMap((violation) => violation.terms)).toEqual([
      'sandbox link',
      'dangling',
    ]);
  });

  it('flags retired renames in literals and identifiers with the settled replacement', () => {
    const root = fixtureRoot(
      {
        'src/main/retired.ts': [
          "export const label = 'Open the Questions Tab';",
          'export const scratchpad = 1;',
          '// Open the Questions Tab in a comment is ignored.',
          "export const clean = 'Open the Feedback Tab';",
        ].join('\n'),
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = checkGlossary(root);

    expect(
      result.retiredViolations.map((violation) => ({
        file: violation.file,
        line: violation.line,
        kind: violation.kind,
        retired: violation.retired,
        replacement: violation.replacement,
      })),
    ).toEqual([
      {
        file: 'src/main/retired.ts',
        line: 1,
        kind: 'literal',
        retired: 'questions tab',
        replacement: 'Feedback Tab',
      },
      {
        file: 'src/main/retired.ts',
        line: 2,
        kind: 'identifier',
        retired: 'scratchpad',
        replacement: 'Project Note',
      },
    ]);
  });

  it('passes a clean fixture that already uses the settled terms', () => {
    const root = fixtureRoot(
      {
        'src/main/clean.ts': [
          "export const label = 'Open the Feedback Tab and the Retro Handoff';",
          "export const description = 'Review the Project Note on the Project Overview';",
        ].join('\n'),
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = checkGlossary(root);

    expect(result.violations).toEqual([]);
    expect(result.retiredViolations).toEqual([]);
  });

  it('ignores avoided wording inside comments', () => {
    const root = fixtureRoot(
      {
        'src/main/commented.ts': `// Removes the stale Sandbox link; the comment is not scanned.\nexport const ok = 1;\n`,
      },
      'sandbox link, sandbox binding, dangling, project root',
    );

    expect(checkGlossary(root).violations).toEqual([]);
  });
}, 30000);

describe('unused export detection across module boundaries', () => {
  it('flags an unused re-export and the declaration only it pointed at', () => {
    const root = fixtureRoot(
      {
        'src/shared/dep.ts': 'export const usedDirectly = 1;\nexport const onlyReExported = 2;\n',
        'src/shared/barrel.ts': "export { onlyReExported } from './dep';\n",
        'src/shared/runner.ts':
          "import { usedDirectly } from './dep';\nfunction run(): number {\n  return usedDirectly;\n}\nrun();\n",
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = unusedIn(root);

    expect(result.unused).toEqual([
      'src/shared/barrel.ts:onlyReExported',
      'src/shared/dep.ts:onlyReExported',
    ]);
  });

  it('credits a re-export its importers and the declaration behind it', () => {
    const root = fixtureRoot(
      {
        'src/shared/dep.ts': 'export const reExported = 1;\n',
        'src/shared/barrel.ts': "export { reExported } from './dep';\n",
        'src/shared/runner.ts':
          "import { reExported } from './barrel';\nfunction run(): number {\n  return reExported;\n}\nrun();\n",
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = unusedIn(root);

    expect(result.unused).toEqual([]);
  });

  it('does not let an unconsumed re-export or its import specifier mask a dead export', () => {
    const root = fixtureRoot(
      {
        'src/shared/dep.ts': 'export const masked = 1;\n',
        'src/shared/barrel.ts': "import { masked } from './dep';\nexport { masked };\n",
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = unusedIn(root);

    expect(result.unused).toEqual(['src/shared/barrel.ts:masked', 'src/shared/dep.ts:masked']);
  });

  it('flags a self-recursive export but keeps one with a real consumer in its own module', () => {
    const root = fixtureRoot(
      {
        'src/shared/dep.ts': [
          'export function recursiveOnly(depth: number): number {',
          '  return depth <= 0 ? 0 : recursiveOnly(depth - 1);',
          '}',
          'export function helper(): number {',
          '  return 1;',
          '}',
          'export function entry(): number {',
          '  return helper();',
          '}',
          'function local(): number {',
          '  return 1;',
          '}',
          'export { local };',
        ].join('\n'),
        'src/shared/runner.ts':
          "import { entry } from './dep';\nfunction run(): number {\n  return entry();\n}\nrun();\n",
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = unusedIn(root);

    expect(result.unused).toEqual(['src/shared/dep.ts:local', 'src/shared/dep.ts:recursiveOnly']);
  });

  it('counts type-only consumers', () => {
    const root = fixtureRoot(
      {
        'src/shared/dep.ts': 'export interface Shape {\n  readonly name: string;\n}\n',
        'src/shared/runner.ts':
          "import type { Shape } from './dep';\nfunction run(shape: Shape): string {\n  return shape.name;\n}\nrun({ name: 'a' });\n",
      },
      'sandbox link, sandbox binding, dangling, project root',
    );
    const result = unusedIn(root);

    expect(result.unused).toEqual([]);
  });
}, 30000);

describe('input limit drift guard', () => {
  it('keeps renderer maxLength inputs, schemas, parsers and shared constants aligned', () => {
    const result = inputLimits.checkInputLimits({
      rootDir,
      srcDir: path.join(rootDir, 'src'),
    });

    expect(result.violations).toEqual([]);
    expect(result.rendererLimitCount).toBe(7);
    expect(result.schemaLimitCount).toBe(4);
    expect(result.constants['QUESTIONNAIRE_ANSWER_MAX_LENGTH']).toBe(20000);
    expect(result.constants['QUESTIONNAIRE_REMARKS_MAX_LENGTH']).toBe(20000);
  }, 30000);

  it('flags a renderer maxLength literal and a bridge hardcoded length cap', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pocockpit-limits-'));
    cleanups.push(() => {
      rmSync(root, { recursive: true, force: true });
    });
    cpSync(path.join(rootDir, 'src'), path.join(root, 'src'), { recursive: true });
    const questionsPath = path.join(root, 'src/renderer/questions.ts');
    writeFileSync(
      questionsPath,
      readFileSync(questionsPath, 'utf8').replace(
        'textarea.maxLength = QUESTIONNAIRE_ANSWER_MAX_LENGTH;',
        'textarea.maxLength = 20000;',
      ),
    );
    const bridgePath = path.join(root, 'src/shared/bridge.ts');
    writeFileSync(
      bridgePath,
      readFileSync(bridgePath, 'utf8').replace(
        'remarks.length > QUESTIONNAIRE_REMARKS_MAX_LENGTH',
        'remarks.length > 20000',
      ),
    );

    const result = inputLimits.checkInputLimits({
      rootDir: root,
      srcDir: path.join(root, 'src'),
    });

    expect(result.violations).toEqual(
      expect.arrayContaining([
        expect.stringContaining('src/renderer/questions.ts'),
        expect.stringContaining('QUESTIONNAIRE_ANSWER_MAX_LENGTH'),
        expect.stringContaining('src/shared/bridge.ts'),
        expect.stringContaining('hardcoded length cap 20000'),
      ]),
    );
  }, 30000);
}, 30000);

describe('extension duplication guard', () => {
  const duplicateLines = Array.from(
    { length: 16 },
    (_, index) => `const value${String(index)} = ${String(index)};`,
  );

  it('reports a normalized duplicate block across extension files', () => {
    const duplicates = extensionDuplication.findDuplicateBlocks([
      { path: 'src/main/a-extension.ts', text: duplicateLines.join('\n') },
      {
        path: 'src/main/b-extension.ts',
        text: ['// copied from a', ...duplicateLines.map((line) => `    ${line}`), '// end'].join(
          '\n',
        ),
      },
    ]);

    expect(duplicates).toEqual([
      {
        a: { file: 'src/main/a-extension.ts', line: 1 },
        b: { file: 'src/main/b-extension.ts', line: 2 },
        lineCount: 16,
      },
    ]);
  });

  it('ignores duplicates shorter than the threshold and passes the current tree', () => {
    expect(
      extensionDuplication.findDuplicateBlocks([
        { path: 'src/main/a-extension.ts', text: duplicateLines.slice(0, 5).join('\n') },
        { path: 'src/main/b-extension.ts', text: duplicateLines.slice(0, 5).join('\n') },
      ]),
    ).toEqual([]);
    expect(
      extensionDuplication.checkExtensionDuplication({
        rootDir,
        srcDir: path.join(rootDir, 'src'),
      }).duplicates,
    ).toEqual([]);
  }, 30000);
}, 30000);

describe('test source-substring assertion guard', () => {
  const sourceTest = [
    "import { readFileSync } from 'node:fs';",
    "import path from 'node:path';",
    "import { functionBody } from './helpers/source';",
    "const root = path.resolve(__dirname, '..');",
    "const source = readFileSync(path.join(root, 'src/feature.ts'), 'utf8');",
    "const body = functionBody(source, 'feature');",
    "it('source', () => {",
    "  expect(source).toContain('feature');",
    '  expect(body).toMatch(/feature/);',
    "  expect(source).not.toContain('other');",
    '});',
  ].join('\n');
  const behaviourTest = [
    "import { feature } from '../src/feature';",
    "it('behaviour', () => {",
    '  expect(feature()).toBe(1);',
    '});',
  ].join('\n');

  it('detects readFileSync and functionBody assertions but ignores behaviour tests', () => {
    const occurrences = sourceAssertions.findSourceSubstringAssertions([
      { path: 'tests/source.test.ts', text: sourceTest },
      { path: 'tests/behaviour.test.ts', text: behaviourTest },
    ]);

    expect(
      occurrences.map((occurrence) => ({
        file: occurrence.file,
        line: occurrence.line,
        snippet: occurrence.snippet,
      })),
    ).toEqual([
      { file: 'tests/source.test.ts', line: 8, snippet: 'expect(source).toContain' },
      { file: 'tests/source.test.ts', line: 9, snippet: 'expect(body).toMatch' },
      { file: 'tests/source.test.ts', line: 10, snippet: 'expect(source).not.toContain' },
    ]);
  });

  it('allows baseline occurrences and flags new or stale entries', () => {
    const occurrences = sourceAssertions.findSourceSubstringAssertions([
      { path: 'tests/source.test.ts', text: sourceTest },
    ]);
    const allowed = {
      version: 1,
      entries: {
        'tests/source.test.ts': {
          'expect(source).toContain': 1,
          'expect(body).toMatch': 1,
          'expect(source).not.toContain': 1,
        },
      },
    };
    expect(sourceAssertions.compareOccurrencesToBaseline(occurrences, allowed)).toEqual({
      violations: [],
      stale: [],
    });

    const partial = {
      version: 1,
      entries: {
        'tests/source.test.ts': {
          'expect(source).toContain': 1,
        },
      },
    };
    const partialResult = sourceAssertions.compareOccurrencesToBaseline(occurrences, partial);
    expect(partialResult.violations.map((violation) => violation.snippet)).toEqual([
      'expect(body).toMatch',
      'expect(source).not.toContain',
    ]);
    expect(partialResult.stale).toEqual([]);

    const staleResult = sourceAssertions.compareOccurrencesToBaseline(occurrences, {
      version: 1,
      entries: {
        'tests/source.test.ts': {
          'expect(source).toContain': 2,
          'expect(body).toMatch': 1,
          'expect(source).not.toContain': 1,
        },
      },
    });
    expect(staleResult.violations).toEqual([]);
    expect(staleResult.stale).toEqual([
      { file: 'tests/source.test.ts', snippet: 'expect(source).toContain', expected: 2, actual: 1 },
    ]);
  });
}, 30000);

describe('prototype palette guard', () => {
  const styleCss = [
    ':root {',
    '  color: #ffffff;',
    '  background: rgba(0, 0, 0, 0.05);',
    '  border-color: hsl(210, 50%, 40%);',
    '  accent-color: #0e7490;',
    '}',
  ].join('\n');

  function paletteFixture(htmlFiles: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(path.join(tmpdir(), 'pocockpit-palette-'));
    cleanups.push(() => {
      rmSync(root, { recursive: true, force: true });
    });
    const stylePath = path.join(root, 'src/renderer/style.css');
    mkdirSync(path.dirname(stylePath), { recursive: true });
    writeFileSync(stylePath, styleCss);
    for (const [relativePath, content] of Object.entries(htmlFiles)) {
      const target = path.join(root, relativePath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    return root;
  }

  it('flags invented literal colors with file and line while allowing stylesheet colors', () => {
    const root = paletteFixture({
      'prototype/archive/index.html': [
        '<!doctype html>',
        '<style>',
        '.ok { color: #FFFFFF; background: rgba(0,0,0,0.050); border-color: hsl(210 50% 40%); }',
        '.bad { color: #123456; background: rgb(1, 2, 3); }',
        '</style>',
        '<div style="color: #0E7490; border-color: #abcdef"></div>',
        '<a href="#abc">not a color</a>',
      ].join('\n'),
    });

    const result = prototypePalette.checkPrototypePalette({ rootDir: root });

    expect(result.scannedFiles).toBe(1);
    expect(
      result.violations.map((violation) => ({
        file: violation.file,
        line: violation.line,
        value: violation.value,
        normalized: violation.normalized,
      })),
    ).toEqual([
      { file: 'prototype/archive/index.html', line: 4, value: '#123456', normalized: '#123456' },
      {
        file: 'prototype/archive/index.html',
        line: 4,
        value: 'rgb(1, 2, 3)',
        normalized: 'rgb(1,2,3)',
      },
      {
        file: 'prototype/archive/index.html',
        line: 6,
        value: '#abcdef',
        normalized: '#abcdef',
      },
    ]);
  });

  it('passes a prototype that only reuses stylesheet palette literals', () => {
    const root = paletteFixture({
      'prototype/clean.html': [
        '<style>',
        '.a { color: #fff; background: RGBA(0, 0, 0, 0.05); }',
        '.b { border-color: hsl(210, 50%, 40%); outline-color: #0e7490; }',
        '</style>',
        '<p style="color: #FFFFFF">ok</p>',
      ].join('\n'),
    });

    const result = prototypePalette.checkPrototypePalette({ rootDir: root });

    expect(result.violations).toEqual([]);
    expect(result.scannedFiles).toBe(1);
  });

  it('passes cleanly when the repository has no prototype directory', () => {
    const root = paletteFixture({});

    const result = prototypePalette.checkPrototypePalette({ rootDir: root });

    expect(result.violations).toEqual([]);
    expect(result.scannedFiles).toBe(0);
    expect(result.allowedColors).toContain('#ffffff');
    expect(result.allowedColors).toContain('rgba(0,0,0,0.05)');
  });

  it('normalizes equivalent color spellings for comparison', () => {
    expect(prototypePalette.normalizeColor('#FFF')).toBe('#ffffff');
    expect(prototypePalette.normalizeColor('#ffffffFF')).toBe('#ffffff');
    expect(prototypePalette.normalizeColor('rgba(0, 0, 0, 1)')).toBe('rgb(0,0,0)');
    expect(prototypePalette.normalizeColor('rgb(0 0 0 / 50%)')).toBe('rgba(0,0,0,0.5)');
    expect(prototypePalette.normalizeColor('hsla(210 50% 40% / 100%)')).toBe('hsl(210,50%,40%)');
  });
}, 30000);

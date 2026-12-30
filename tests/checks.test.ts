import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

interface GlossaryResult {
  readonly missingTerms: readonly string[];
  readonly violations: readonly GlossaryViolation[];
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

const rootDir = path.resolve(__dirname, '..');
const cleanups: (() => void)[] = [];
let glossary: GlossaryModule;
let unusedExports: UnusedExportsModule;

beforeAll(async () => {
  glossary = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-glossary-vocabulary.mjs')).href
  )) as GlossaryModule;
  unusedExports = (await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'check-unused-exports.mjs')).href
  )) as UnusedExportsModule;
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

  it('ignores avoided wording inside comments', () => {
    const root = fixtureRoot(
      {
        'src/main/commented.ts': `// Removes the stale Sandbox link; the comment is not scanned.\nexport const ok = 1;\n`,
      },
      'sandbox link, sandbox binding, dangling, project root',
    );

    expect(checkGlossary(root).violations).toEqual([]);
  });
});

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
});

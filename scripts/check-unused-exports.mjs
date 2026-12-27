import { readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

// Exports that production code never references on purpose: their only
// consumers are tests or a dynamic entry (an extension module loaded by path),
// so the rule below cannot see a `src/` reference. Each entry states why.
const ALLOWLIST = new Map([
  [
    'src/main/sandbox-child-extension.ts:default',
    'loaded by path as a pi-subagents required child extension in sandbox-child-registration.ts',
  ],
  [
    'src/shared/draft.ts:openDraft',
    'exercised by tests/draft.test.ts only; the renderer keeps its own draft state',
  ],
  [
    'src/shared/sandbox-agent.ts:SANDBOX_PROMPT_TEXT',
    'prompt section is assembled in sandbox-extension.ts from its parts; tests assert the rendered prompt',
  ],
  [
    'src/shared/sandbox-agent.ts:sandboxStatusText',
    'agents read the rendered status through renderSandboxStatus; tests assert the plain-text status',
  ],
]);

function listSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

function repoPath(file) {
  return relative(ROOT, file).split(sep).join('/');
}

function declarationNameNodes(symbol) {
  const nodes = [];
  for (const declaration of symbol.getDeclarations() ?? []) {
    if (ts.isVariableDeclaration(declaration)) {
      if (ts.isIdentifier(declaration.name)) {
        nodes.push(declaration.name);
      }
      continue;
    }
    if (ts.isExportSpecifier(declaration)) {
      nodes.push(declaration.propertyName ?? declaration.name, declaration.name);
      continue;
    }
    const name = 'name' in declaration ? declaration.name : undefined;
    if (name !== undefined && ts.isIdentifier(name)) {
      nodes.push(name);
    }
  }
  return nodes;
}

function resolveAlias(checker, symbol) {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function createProgram(files) {
  return ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    isolatedModules: true,
    types: [],
  });
}

// A reference is any identifier under `src/` that resolves to the symbol; the
// declaration's own name is excluded, so only real uses (including through
// imports and type positions) count. Comments and string literals never count.
function collectReferenceCounts(program, checker, files, excluded) {
  const counts = new Map();
  const visit = (node) => {
    if (!excluded.has(node) && ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (symbol !== undefined) {
        const target = resolveAlias(checker, symbol);
        counts.set(target, (counts.get(target) ?? 0) + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile !== undefined) {
      visit(sourceFile);
    }
  }
  return counts;
}

export function findUnusedExports() {
  const files = listSourceFiles(SRC_DIR);
  const program = createProgram(files);
  const checker = program.getTypeChecker();
  const declaredFiles = files.filter((file) => !file.endsWith('.d.ts'));
  const excluded = new Set();
  const exported = [];

  for (const file of declaredFiles) {
    const sourceFile = program.getSourceFile(file);
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol === undefined) {
      continue;
    }
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      for (const node of declarationNameNodes(symbol)) {
        excluded.add(node);
      }
      // Re-exports (`export { x } from './y'`) are aliases: count references to the
      // declaration they point at, not to the local alias symbol.
      exported.push({
        key: `${repoPath(file)}:${symbol.getName()}`,
        target: resolveAlias(checker, symbol),
      });
    }
  }

  const counts = collectReferenceCounts(program, checker, files, excluded);
  const unused = [];
  const allowlisted = new Set();
  for (const entry of exported) {
    if ((counts.get(entry.target) ?? 0) > 0) {
      continue;
    }
    if (ALLOWLIST.has(entry.key)) {
      allowlisted.add(entry.key);
      continue;
    }
    unused.push(entry.key);
  }

  const stale = [...ALLOWLIST.keys()].filter((key) => !allowlisted.has(key));
  return { unused: unused.sort(), stale: stale.sort() };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { unused, stale } = findUnusedExports();
  if (unused.length > 0) {
    console.error('Exported symbols with no reference inside src/ (tests do not count):');
    for (const key of unused) {
      console.error(`  ${key}`);
    }
  }
  if (stale.length > 0) {
    console.error('Allowlist entries that are no longer unused (remove them):');
    for (const key of stale) {
      console.error(`  ${key}`);
    }
  }
  if (unused.length > 0 || stale.length > 0) {
    process.exit(1);
  }
  console.log('No unused exports in src/.');
}

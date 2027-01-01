import { readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

// Exports with no `src/` consumer on purpose: the allowlist reason states the test or dynamic entry.
const ALLOWLIST = new Map([
  [
    'src/main/sandbox-child-extension.ts:default',
    'loaded by path as a pi-subagents required child extension in sandbox-child-registration.ts',
  ],
  [
    'src/shared/sandbox-agent.ts:SANDBOX_PROMPT_TEXT',
    'prompt section is assembled in sandbox-extension.ts from its parts; tests assert the rendered prompt',
  ],
  [
    'src/shared/sandbox-agent.ts:sandboxStatusText',
    'agents read the rendered status through renderSandboxStatus; tests assert the plain-text status',
  ],
  [
    'src/main/conversation-legacy.ts:readLegacyTranscript',
    'Conversation contract consumed by the Session manager/Conversation bridge track (#178); Ticket A ships the module first',
  ],
  [
    'src/main/conversation-store.ts:createConversationStore',
    'Conversation contract consumed by src/main/index.ts and Session manager in the Conversation wiring track (#178); Ticket A ships the store first',
  ],
  [
    'src/shared/conversation.ts:EMPTY_CONVERSATION_SNAPSHOT',
    'Conversation IPC fallback consumed by the bridge/preload/renderer track (#178); Ticket A ships the shared model first',
  ],
  [
    'src/shared/conversation.ts:formatConversationMeter',
    'Conversation renderer meter formatting consumed by the Conversation Tab renderer track (#178)',
  ],
  [
    'src/shared/conversation.ts:formatPendingRetroSummary',
    'Conversation renderer copy consumed by the pending Retro card in the Conversation Tab renderer track (#178)',
  ],
  [
    'src/shared/conversation.ts:formatResolvedQuestionnaireLine',
    'Conversation renderer copy consumed by resolved Questionnaire lines in the Conversation Tab track (#178)',
  ],
  [
    'src/shared/conversation.ts:parseConversationSnapshot',
    'Conversation IPC parser consumed by the bridge/preload track (#178)',
  ],
  [
    'src/shared/conversation.ts:validateTalkParams',
    'Conversation talk payload validation consumed by the talk extension and worker track (#178)',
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

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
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

function moduleExports(checker, moduleSymbol) {
  return moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol);
}

function exportSymbolNamed(checker, moduleSymbol, name) {
  return moduleExports(checker, moduleSymbol).find((symbol) => symbol.getName() === name);
}

function link(labels, from, to) {
  if (from === undefined || to === undefined || from === to) {
    return;
  }
  const existing = labels.get(from);
  if (existing === undefined) {
    labels.set(from, new Set([to]));
    return;
  }
  existing.add(to);
}

function importDeclarationOf(node) {
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (ts.isImportDeclaration(current)) {
      return current;
    }
  }
  return undefined;
}

function isAlias(symbol) {
  return (symbol.flags & ts.SymbolFlags.Alias) !== 0;
}

function isDeclarationName(node, symbol) {
  for (const declaration of symbol.getDeclarations() ?? []) {
    if (declaration === node) {
      return true;
    }
    if ('name' in declaration && declaration.name === node) {
      return true;
    }
  }
  return false;
}

// A symbol referenced inside its own declaration (recursion, `new Self()`) is not a consumer.
function isInsideOwnDeclaration(node, symbol) {
  const declarations = new Set(symbol.getDeclarations() ?? []);
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (declarations.has(current)) {
      return true;
    }
  }
  return false;
}

// Usage flows along import and re-export links, so an unconsumed re-export leaves its target unused.
function collectUsage(program, checker, files) {
  const roots = new Set();
  const consumers = new Map();

  for (const file of files) {
    const sourceFile = program.getSourceFile(file);
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    for (const symbol of moduleExports(checker, moduleSymbol)) {
      if (isAlias(symbol)) {
        link(
          consumers,
          symbol,
          checker.getImmediateAliasedSymbol(symbol) ?? checker.getAliasedSymbol(symbol),
        );
      }
    }
  }

  const visit = (node) => {
    if (ts.isImportSpecifier(node)) {
      const local = checker.getSymbolAtLocation(node.name);
      const importedName = (node.propertyName ?? node.name).text;
      const importedFrom = checker.getSymbolAtLocation(importDeclarationOf(node).moduleSpecifier);
      link(consumers, local, exportSymbolNamed(checker, importedFrom, importedName));
      return;
    }
    if (ts.isImportClause(node)) {
      const importedFrom = checker.getSymbolAtLocation(importDeclarationOf(node).moduleSpecifier);
      if (node.name !== undefined) {
        link(
          consumers,
          checker.getSymbolAtLocation(node.name),
          exportSymbolNamed(checker, importedFrom, 'default'),
        );
      }
      if (node.namedBindings !== undefined) {
        visit(node.namedBindings);
      }
      return;
    }
    if (ts.isExportSpecifier(node) || ts.isNamespaceImport(node)) {
      return;
    }
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (
        symbol !== undefined &&
        !isDeclarationName(node, symbol) &&
        !isInsideOwnDeclaration(node, symbol)
      ) {
        roots.add(symbol);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile !== undefined) {
      visit(sourceFile);
    }
  }

  const used = new Set(roots);
  const pending = [...roots];
  while (pending.length > 0) {
    for (const next of consumers.get(pending.pop()) ?? []) {
      if (!used.has(next)) {
        used.add(next);
        pending.push(next);
      }
    }
  }
  return used;
}

export function findUnusedExports(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const srcDir = options.srcDir ?? SRC_DIR;
  const allowlist = options.allowlist ?? ALLOWLIST;
  const files = listSourceFiles(srcDir);
  const program = createProgram(files);
  const checker = program.getTypeChecker();
  const used = collectUsage(program, checker, files);

  const unused = [];
  const allowlisted = new Set();
  for (const file of files) {
    if (file.endsWith('.d.ts')) {
      continue;
    }
    const moduleSymbol = checker.getSymbolAtLocation(program.getSourceFile(file));
    for (const symbol of moduleExports(checker, moduleSymbol)) {
      if (used.has(symbol)) {
        continue;
      }
      const key = `${repoPath(rootDir, file)}:${symbol.getName()}`;
      if (allowlist.has(key)) {
        allowlisted.add(key);
        continue;
      }
      unused.push(key);
    }
  }

  const stale = [...allowlist.keys()].filter((key) => !allowlisted.has(key));
  return { unused: unused.sort(), stale: stale.sort() };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { unused, stale } = findUnusedExports();
  if (unused.length > 0) {
    console.error('Exported symbols no src/ code consumes (tests do not count):');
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

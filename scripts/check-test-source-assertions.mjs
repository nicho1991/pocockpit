import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = join(ROOT, 'scripts', 'test-source-assertions-baseline.json');

// Baseline file shape (deterministic across formatting: whitespace-normalized assertions, no line numbers):
// {
//   "version": 1,
//   "entries": {
//     "tests/renderer-retros.test.ts": {
//       "expect(detail).toContain": 42
//     }
//   }
// }
// Only existing legacy occurrences are allowed; any new occurrence fails and must be replaced by a
// behaviour-level test. Removing legacy assertions makes the matching baseline entry stale.
const BASELINE_VERSION = 1;

export function listTestFiles(testDir) {
  const files = [];
  for (const entry of readdirSync(testDir, { withFileTypes: true })) {
    const path = join(testDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTestFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      files.push(path);
    }
  }
  return files.sort();
}

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function normalizeText(text) {
  return text.replace(/\s+/gu, ' ').trim();
}

function pathText(node, bindings) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      value += pathText(span.expression, bindings) ?? '${?}';
      value += span.literal.text;
    }
    return value;
  }
  if (ts.isIdentifier(node)) {
    if (node.text === '__dirname') {
      return '__dirname';
    }
    const binding = bindings.get(node.text);
    return binding === undefined ? null : pathText(binding, bindings);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = pathText(node.left, bindings);
    const right = pathText(node.right, bindings);
    return left === null || right === null ? null : `${left}/${right}`;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const callee = node.expression;
    const owner = ts.isIdentifier(callee.expression) ? callee.expression.text : '';
    if (owner === 'path' && (callee.name.text === 'join' || callee.name.text === 'resolve')) {
      const parts = node.arguments.map((argument) => pathText(argument, bindings) ?? '${?}');
      return parts.join('/');
    }
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const binding = bindings.get(node.expression.text);
    if (binding !== undefined) {
      const base = pathText(binding, bindings);
      return base === null ? null : `${base}.${node.name.text}`;
    }
  }
  return null;
}

function buildPathBindings(sourceFile) {
  const initial = new Map();
  const declarations = [];
  const collect = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      declarations.push({ name: node.name.text, initializer: node.initializer });
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  const bindings = new Map(initial);
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const declaration of declarations) {
      if (pathText(declaration.initializer, bindings) !== null) {
        if (!bindings.has(declaration.name)) {
          bindings.set(declaration.name, declaration.initializer);
          changed = true;
        }
      }
    }
    if (!changed) {
      break;
    }
  }
  return bindings;
}

function isSourcePath(text) {
  if (text === null) {
    return false;
  }
  const normalized = text.replace(/\\/gu, '/');
  return /(?:^|\/)src\//u.test(normalized) || normalized.endsWith('/src') || normalized === 'src';
}

function containsSourcePath(node, bindings) {
  const text = pathText(node, bindings);
  if (isSourcePath(text)) {
    return true;
  }
  let found = false;
  const visit = (current) => {
    if (found) {
      return;
    }
    if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current)) {
      if (isSourcePath(current.text)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

// Source reads: readFileSync on a src/ path, or helpers/source.ts functionBody().
function sourceReadTainted(node, bindings, scope) {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  if (ts.isIdentifier(node.expression)) {
    const name = node.expression.text;
    if (name === 'functionBody') {
      return true;
    }
    if (name === 'readFileSync') {
      return node.arguments.length > 0 && containsSourcePath(node.arguments[0], bindings);
    }
    const binding = scope.get(name);
    if (binding !== undefined) {
      return binding.fnReturnTainted === true;
    }
    return false;
  }
  if (ts.isPropertyAccessExpression(node.expression)) {
    // Helpers such as `pattern.exec(styleSource)` derive their result from source text.
    return node.arguments.some((argument) => isTainted(argument, bindings, scope));
  }
  return false;
}

function isTainted(node, bindings, scope) {
  if (node === undefined) {
    return false;
  }
  if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)) {
    return false;
  }
  if (ts.isIdentifier(node)) {
    const binding = scope.get(node.text);
    return binding !== undefined && binding.tainted === true;
  }
  if (ts.isParenthesizedExpression(node)) {
    return isTainted(node.expression, bindings, scope);
  }
  if (
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    return isTainted(node.expression, bindings, scope);
  }
  if (ts.isPropertyAccessExpression(node)) {
    return isTainted(node.expression, bindings, scope);
  }
  if (ts.isElementAccessExpression(node)) {
    return isTainted(node.expression, bindings, scope);
  }
  if (ts.isCallExpression(node)) {
    if (sourceReadTainted(node, bindings, scope)) {
      return true;
    }
    if (ts.isPropertyAccessExpression(node.expression)) {
      if (isTainted(node.expression.expression, bindings, scope)) {
        return true;
      }
    }
    return node.arguments.some((argument) => isTainted(argument, bindings, scope));
  }
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.some((span) => isTainted(span.expression, bindings, scope));
  }
  if (ts.isBinaryExpression(node)) {
    return isTainted(node.left, bindings, scope) || isTainted(node.right, bindings, scope);
  }
  if (ts.isConditionalExpression(node)) {
    return isTainted(node.whenTrue, bindings, scope) || isTainted(node.whenFalse, bindings, scope);
  }
  return false;
}

function analyzeSourceFile(sourceFile) {
  const bindings = buildPathBindings(sourceFile);
  const occurrences = [];

  const record = (node, subject, matcher, negated) => {
    occurrences.push({
      line: lineOf(sourceFile, node),
      subject: normalizeText(subject.getText(sourceFile)),
      matcher,
      negated,
      snippet: `expect(${normalizeText(subject.getText(sourceFile))}).${negated ? 'not.' : ''}${matcher}`,
    });
  };

  const includesOnTainted = (node, scope) => {
    let found = null;
    const visit = (current) => {
      if (found !== null) {
        return;
      }
      if (
        ts.isCallExpression(current) &&
        ts.isPropertyAccessExpression(current.expression) &&
        current.expression.name.text === 'includes' &&
        isTainted(current.expression.expression, bindings, scope)
      ) {
        found = current.expression.expression;
        return;
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
    return found;
  };

  const assertionAt = (node, scope) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
      return;
    }
    const matcherName = node.expression.name.text;
    if (matcherName === 'toContain' || matcherName === 'toMatch') {
      let target = node.expression.expression;
      let negated = false;
      if (ts.isPropertyAccessExpression(target) && target.name.text === 'not') {
        negated = true;
        target = target.expression;
      }
      if (
        ts.isCallExpression(target) &&
        ts.isIdentifier(target.expression) &&
        target.expression.text === 'expect' &&
        target.arguments.length > 0
      ) {
        const subject = target.arguments[0];
        if (isTainted(subject, bindings, scope)) {
          record(node, subject, matcherName, negated);
        }
      }
      return;
    }
    if (
      matcherName === 'toBe' &&
      node.arguments.length > 0 &&
      ts.isCallExpression(node.expression.expression) &&
      ts.isIdentifier(node.expression.expression.expression) &&
      node.expression.expression.expression.text === 'expect' &&
      node.expression.expression.arguments.length > 0
    ) {
      const subject = node.expression.expression.arguments[0];
      const receiver = includesOnTainted(subject, scope);
      if (receiver !== null) {
        record(node, receiver, 'includes', false);
      }
    }
  };

  const analyzeFunction = (node, parentScope) => {
    const fnScope = new Map(parentScope);
    for (const parameter of node.parameters) {
      if (ts.isIdentifier(parameter.name)) {
        fnScope.set(parameter.name.text, { tainted: false, fnReturnTainted: false });
      }
    }
    const context = { returnTainted: false };
    if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
      if (isTainted(node.body, bindings, fnScope)) {
        context.returnTainted = true;
      }
      analyzeExpression(node.body, fnScope, context);
    } else {
      const body = node.body;
      if (body !== undefined && ts.isBlock(body)) {
        analyzeStatements(body.statements, fnScope, context);
      }
    }
    return context.returnTainted;
  };

  const analyzeExpression = (node, scope, context) => {
    if (node === undefined) {
      return;
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      analyzeFunction(node, scope);
      return;
    }
    assertionAt(node, scope);
    ts.forEachChild(node, (child) => analyzeExpression(child, scope, context));
  };

  const analyzeStatements = (statements, scope, context) => {
    // Pass 1: bind variables and function declarations so helpers can be analyzed before calls.
    for (const statement of statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        if (!scope.has(statement.name.text)) {
          scope.set(statement.name.text, { tainted: false, fnReturnTainted: false });
        }
      }
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name)) {
            continue;
          }
          const name = declaration.name.text;
          const initializer = declaration.initializer;
          if (initializer === undefined) {
            scope.set(name, { tainted: false, fnReturnTainted: false });
          } else if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
            const fnReturnTainted = analyzeFunction(initializer, scope);
            scope.set(name, { tainted: false, fnReturnTainted });
          } else {
            scope.set(name, {
              tainted: isTainted(initializer, bindings, scope),
              fnReturnTainted: false,
            });
          }
        }
      }
    }
    // Pass 2: analyze function declarations with the variables now in scope.
    for (const statement of statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        const fnReturnTainted = analyzeFunction(statement, scope);
        scope.set(statement.name.text, { tainted: false, fnReturnTainted });
      }
    }
    // Pass 3: walk executable statements for assertions.
    for (const statement of statements) {
      if (ts.isVariableStatement(statement) || ts.isFunctionDeclaration(statement)) {
        continue;
      }
      analyzeStatement(statement, scope, context);
    }
  };

  const analyzeStatement = (node, scope, context) => {
    if (ts.isBlock(node)) {
      analyzeStatements(node.statements, new Map(scope), context);
      return;
    }
    if (ts.isReturnStatement(node)) {
      if (node.expression !== undefined) {
        if (isTainted(node.expression, bindings, scope)) {
          context.returnTainted = true;
        }
        analyzeExpression(node.expression, scope, context);
      }
      return;
    }
    if (ts.isIfStatement(node)) {
      analyzeExpression(node.expression, scope, context);
      analyzeStatement(node.thenStatement, scope, context);
      if (node.elseStatement !== undefined) {
        analyzeStatement(node.elseStatement, scope, context);
      }
      return;
    }
    if (ts.isTryStatement(node)) {
      analyzeStatement(node.tryBlock, scope, context);
      if (node.catchClause !== undefined) {
        analyzeStatement(node.catchClause.block, scope, context);
      }
      if (node.finallyBlock !== undefined) {
        analyzeStatement(node.finallyBlock, scope, context);
      }
      return;
    }
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const loopScope = new Map(scope);
      if (node.initializer !== undefined) {
        analyzeStatement(node.initializer, loopScope, context);
      }
      analyzeStatement(node.statement, loopScope, context);
      return;
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      analyzeExpression(node.expression, scope, context);
      analyzeStatement(node.statement, scope, context);
      return;
    }
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
          if (
            ts.isArrowFunction(declaration.initializer) ||
            ts.isFunctionExpression(declaration.initializer)
          ) {
            const fnReturnTainted = analyzeFunction(declaration.initializer, scope);
            scope.set(declaration.name.text, { tainted: false, fnReturnTainted });
          } else {
            scope.set(declaration.name.text, {
              tainted: isTainted(declaration.initializer, bindings, scope),
              fnReturnTainted: false,
            });
            analyzeExpression(declaration.initializer, scope, context);
          }
        }
      }
      return;
    }
    analyzeExpression(node, scope, context);
  };

  analyzeStatements(sourceFile.statements, new Map(), { returnTainted: false });
  return occurrences;
}

export function findSourceSubstringAssertions(files) {
  const results = [];
  for (const file of files) {
    const sourceFile = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
    const occurrences = analyzeSourceFile(sourceFile);
    for (const occurrence of occurrences) {
      results.push({ file: file.path, ...occurrence });
    }
  }
  return results;
}

function normalizeBaseline(baseline) {
  const entries = new Map();
  const rawEntries = baseline?.entries ?? {};
  for (const [file, snippets] of Object.entries(rawEntries)) {
    const map = new Map();
    for (const [snippet, count] of Object.entries(snippets ?? {})) {
      if (Number.isInteger(count) && count > 0) {
        map.set(snippet, count);
      }
    }
    entries.set(file, map);
  }
  return entries;
}

export function compareOccurrencesToBaseline(occurrences, baseline) {
  const allowed = normalizeBaseline(baseline);
  const seen = new Map();
  const violations = [];
  for (const occurrence of occurrences) {
    const key = `${occurrence.file}\u0000${occurrence.snippet}`;
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    const limit = allowed.get(occurrence.file)?.get(occurrence.snippet) ?? 0;
    if (index >= limit) {
      violations.push(occurrence);
    }
  }
  const stale = [];
  for (const [file, snippets] of allowed) {
    for (const [snippet, count] of snippets) {
      const actual = seen.get(`${file}\u0000${snippet}`) ?? 0;
      if (actual < count) {
        stale.push({ file, snippet, expected: count, actual });
      }
    }
  }
  return { violations, stale };
}

function loadBaseline(baselinePath) {
  const parsed = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (parsed.version !== BASELINE_VERSION) {
    throw new Error(`unsupported baseline version ${String(parsed.version)}`);
  }
  return parsed;
}

export function checkTestSourceAssertions(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const testDir = options.testDir ?? join(rootDir, 'tests');
  const baselinePath =
    options.baselinePath ?? join(rootDir, 'scripts', 'test-source-assertions-baseline.json');
  const files = listTestFiles(testDir).map((file) => ({
    path: repoPath(rootDir, file),
    text: readFileSync(file, 'utf8'),
  }));
  const occurrences = findSourceSubstringAssertions(files);
  const baseline = options.baseline ?? loadBaseline(baselinePath);
  const { violations, stale } = compareOccurrencesToBaseline(occurrences, baseline);
  return {
    occurrences,
    violations,
    stale,
    scannedFiles: files.length,
    baselineEntries: [...normalizeBaseline(baseline).values()].reduce(
      (total, map) => total + [...map.values()].reduce((sum, count) => sum + count, 0),
      0,
    ),
  };
}

export { BASELINE_PATH, BASELINE_VERSION };

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { violations, stale, baselineEntries } = checkTestSourceAssertions();
  if (violations.length > 0) {
    console.error('Source-substring assertions in tests/ (assert behaviour, not source text):');
    for (const violation of violations) {
      console.error(`  ${violation.file}:${String(violation.line)} ${violation.snippet}`);
    }
    console.error(
      'Replace these with behaviour tests (call the module or render the DOM). Do not add legacy entries to scripts/test-source-assertions-baseline.json.',
    );
  }
  if (stale.length > 0) {
    console.error('Stale entries in scripts/test-source-assertions-baseline.json (remove them):');
    for (const entry of stale) {
      console.error(
        `  ${entry.file}: ${entry.snippet} (expected ${String(entry.expected)}, found ${String(entry.actual)})`,
      );
    }
  }
  if (violations.length > 0 || stale.length > 0) {
    process.exit(1);
  }
  console.log(
    `Test source-assertion clean: ${String(baselineEntries)} legacy baseline occurrences allowed; no new source-substring assertions.`,
  );
}

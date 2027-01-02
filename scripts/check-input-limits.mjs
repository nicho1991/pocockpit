import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

// Every bounded input must use one shared limit constant from src/shared/.
// Registry entries name the renderer input (enclosing function + element variable) and its constant.
const RENDERER_LIMITS = [
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildPendingDetail',
    target: 'textarea',
    constant: 'QUESTIONNAIRE_ANSWER_MAX_LENGTH',
  },
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildPendingDetail',
    target: 'remarksInput',
    constant: 'QUESTIONNAIRE_REMARKS_MAX_LENGTH',
  },
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildPendingRetroDetail',
    target: 'fixInput',
    constant: 'RETRO_FIX_MAX_LENGTH',
  },
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildPendingRetroDetail',
    target: 'remarksInput',
    constant: 'RETRO_REMARKS_MAX_LENGTH',
  },
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildRetroAdditionCard',
    target: 'descriptionInput',
    constant: 'RETRO_ADDITION_DESCRIPTION_MAX_LENGTH',
  },
  {
    file: 'src/renderer/questions.ts',
    fn: 'buildRetroAdditionCard',
    target: 'noteInput',
    constant: 'RETRO_ADDITION_NOTE_MAX_LENGTH',
  },
  {
    file: 'src/renderer/rename-editor.ts',
    fn: 'buildElements',
    target: 'input',
    constant: 'SESSION_TITLE_MAX_LENGTH',
  },
];

const SCHEMA_LIMITS = [
  {
    file: 'src/main/questionnaire-extension.ts',
    property: 'context',
    constant: 'QUESTIONNAIRE_CONTEXT_MAX_LENGTH',
  },
  {
    file: 'src/main/conversation-extension.ts',
    property: 'context',
    constant: 'QUESTIONNAIRE_CONTEXT_MAX_LENGTH',
  },
  {
    file: 'src/main/retro-extension.ts',
    property: 'context',
    constant: 'RETRO_CONTEXT_MAX_LENGTH',
  },
  {
    file: 'src/main/retro-extension.ts',
    property: 'acceptedFix',
    constant: 'RETRO_FIX_MAX_LENGTH',
  },
];

const SHARED_VALIDATION_LIMITS = [
  {
    file: 'src/shared/questionnaire.ts',
    fn: 'validateQuestionnaireParams',
    constants: [
      'QUESTIONNAIRE_CONTEXT_MAX_LENGTH',
      'QUESTIONNAIRE_PROMPT_MAX_LENGTH',
      'QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH',
      'QUESTIONNAIRE_MAX_QUESTIONS',
      'QUESTIONNAIRE_MIN_QUESTIONS',
    ],
  },
  {
    file: 'src/shared/retro.ts',
    fn: 'validateRetroParams',
    constants: [
      'RETRO_CONTEXT_MAX_LENGTH',
      'RETRO_TITLE_MAX_LENGTH',
      'RETRO_FINDING_MAX_LENGTH',
      'RETRO_RECOMMENDATION_MAX_LENGTH',
      'RETRO_FIX_MAX_LENGTH',
      'RETRO_MAX_ITEMS',
    ],
  },
  {
    file: 'src/shared/conversation.ts',
    fn: 'validateTalkParams',
    constants: ['TALK_MESSAGE_MAX_LENGTH'],
  },
  {
    file: 'src/shared/session.ts',
    fn: 'checkSessionName',
    constants: ['SESSION_TITLE_MAX_LENGTH'],
  },
];

const PARSER_LIMITS = [
  {
    file: 'src/shared/bridge.ts',
    fn: 'parseQuestionnaireSubmitRequest',
    constants: [
      'QUESTIONNAIRE_ANSWER_MAX_LENGTH',
      'QUESTIONNAIRE_REMARKS_MAX_LENGTH',
      'QUESTIONNAIRE_MAX_QUESTIONS',
    ],
  },
  {
    file: 'src/shared/bridge.ts',
    fn: 'parseRetroRedoRequest',
    constants: ['RETRO_REMARKS_MAX_LENGTH', 'RETRO_FIX_MAX_LENGTH', 'RETRO_MAX_ITEMS'],
  },
  {
    file: 'src/shared/bridge.ts',
    fn: 'parseRetroSubmitRequest',
    constants: ['RETRO_REMARKS_MAX_LENGTH', 'RETRO_FIX_MAX_LENGTH', 'RETRO_MAX_ITEMS'],
  },
  {
    file: 'src/shared/bridge.ts',
    fn: 'parseConversationSendRequest',
    constants: ['TALK_MESSAGE_MAX_LENGTH'],
  },
  {
    file: 'src/shared/session-worker-protocol.ts',
    fn: 'parseMainToWorkerMessage',
    constants: [
      'QUESTIONNAIRE_ANSWER_MAX_LENGTH',
      'QUESTIONNAIRE_REMARKS_MAX_LENGTH',
      'RETRO_REMARKS_MAX_LENGTH',
      'RETRO_FIX_MAX_LENGTH',
      'RETRO_MAX_ITEMS',
    ],
  },
];

// Numeric length caps outside shared constants are drift bugs.
const NO_NUMERIC_LENGTH_CAPS_FILES = [
  'src/shared/bridge.ts',
  'src/shared/session-worker-protocol.ts',
  'src/shared/questionnaire.ts',
  'src/shared/retro.ts',
  'src/shared/conversation.ts',
  'src/shared/session.ts',
];

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

function listTypeScriptFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTypeScriptFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      files.push(path);
    }
  }
  return files;
}

function parse(file) {
  const text = readFileSync(file, 'utf8');
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function numericValue(expression) {
  if (expression === undefined) {
    return null;
  }
  if (ts.isNumericLiteral(expression)) {
    return Number(expression.text);
  }
  if (
    ts.isPrefixUnaryExpression(expression) &&
    expression.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(expression.operand)
  ) {
    return -Number(expression.operand.text);
  }
  return null;
}

function isExportedVariableDeclaration(node) {
  const statement = node.parent?.parent;
  return (
    ts.isVariableStatement(statement) &&
    (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export) !== 0
  );
}

function exportedNumericConstants(sourceFiles) {
  const constants = new Map();
  const duplicateNames = [];
  for (const [file, sourceFile] of sourceFiles) {
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const isExported = isExportedVariableDeclaration(node);
        const value = numericValue(node.initializer);
        if (
          isExported &&
          value !== null &&
          /^(?:[A-Z0-9_]+_(?:MAX_(?:LENGTH|ITEMS|QUESTIONS)|MIN_QUESTIONS))$/u.test(node.name.text)
        ) {
          if (constants.has(node.name.text)) {
            duplicateNames.push(`${node.name.text} (${file})`);
          }
          constants.set(node.name.text, { value, file });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return { constants, duplicateNames };
}

function importsByFile(sourceFiles) {
  const result = new Map();
  for (const [file, sourceFile] of sourceFiles) {
    const imports = new Map();
    for (const statement of sourceFile.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.importClause === undefined ||
        statement.importClause.namedBindings === undefined ||
        !ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        continue;
      }
      for (const element of statement.importClause.namedBindings.elements) {
        imports.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
    result.set(file, imports);
  }
  return result;
}

function resolveConstant(identifierText, file, imports, constants) {
  const local = identifierText;
  const canonical = constants.has(local) ? local : imports.get(file)?.get(local);
  return canonical !== undefined && constants.has(canonical) ? canonical : null;
}

function referenceExpressionText(node) {
  if (node === undefined) {
    return '';
  }
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  return node.getText();
}

function collectFunctionDeclarations(sourceFile) {
  const declarations = new Map();
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      declarations.set(node.name.text, node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return declarations;
}

function collectReferencedIdentifiers(node) {
  const names = new Set();
  const visit = (current) => {
    if (ts.isIdentifier(current)) {
      names.add(current.text);
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return names;
}

function findNestedPropertyAssignments(node, name) {
  const found = [];
  const visit = (current) => {
    if (
      ts.isPropertyAssignment(current) &&
      ts.isIdentifier(current.name) &&
      current.name.text === name
    ) {
      found.push(current);
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

export function checkInputLimits(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const srcDir = options.srcDir ?? SRC_DIR;
  const files = listTypeScriptFiles(srcDir);
  const sourceFiles = new Map(files.map((file) => [file, parse(file)]));
  const byRepoPath = new Map(
    [...sourceFiles.entries()].map(([file, sourceFile]) => [repoPath(rootDir, file), sourceFile]),
  );
  const { constants, duplicateNames } = exportedNumericConstants(sourceFiles);
  const imports = importsByFile(sourceFiles);
  const violations = [];
  const addViolation = (file, line, message) => {
    violations.push(`${file}:${String(line)} ${message}`);
  };

  for (const duplicate of duplicateNames) {
    violations.push(`duplicate shared limit constant ${duplicate}`);
  }

  const resolveAtPath = (repoFile, identifierText) => {
    const sourceFile = byRepoPath.get(repoFile);
    if (sourceFile === undefined) {
      return null;
    }
    return resolveConstant(identifierText, sourceFile.fileName, imports, constants);
  };

  // Renderer: every .maxLength assignment must be a registered shared constant, and all registered exist.
  const matchedRenderer = new Set();
  for (const file of files) {
    const repoFile = repoPath(rootDir, file);
    if (!repoFile.startsWith('src/renderer/')) {
      continue;
    }
    const sourceFile = sourceFiles.get(file);
    const walk = (node, functionNames) => {
      const nextFunctions =
        ts.isFunctionDeclaration(node) && node.name !== undefined
          ? [...functionNames, node.name.text]
          : ts.isFunctionExpression(node) && node.name !== undefined
            ? [...functionNames, node.name.text]
            : functionNames;
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.name.text === 'maxLength'
      ) {
        const fn = [...nextFunctions].reverse().find((name) => name !== '') ?? '';
        const target = ts.isIdentifier(node.left.expression) ? node.left.expression.text : '';
        const registry = RENDERER_LIMITS.find(
          (entry) => entry.file === repoFile && entry.fn === fn && entry.target === target,
        );
        const line = lineOf(sourceFile, node);
        const assignedText = referenceExpressionText(node.right);
        const canonical = ts.isIdentifier(node.right)
          ? resolveAtPath(repoFile, node.right.text)
          : null;
        if (registry === undefined) {
          addViolation(
            `${repoFile}`,
            line,
            `unregistered renderer maxLength on ${target} in ${fn}; add it to RENDERER_LIMITS with its shared constant`,
          );
        } else {
          matchedRenderer.add(`${registry.file}:${registry.fn}:${registry.target}`);
          if (canonical !== registry.constant) {
            addViolation(
              repoFile,
              line,
              `${target}.maxLength uses ${assignedText}; expected shared constant ${registry.constant}`,
            );
          }
        }
      }
      ts.forEachChild(node, (child) => walk(child, nextFunctions));
    };
    walk(sourceFile, []);
  }
  for (const entry of RENDERER_LIMITS) {
    if (!matchedRenderer.has(`${entry.file}:${entry.fn}:${entry.target}`)) {
      violations.push(
        `${entry.file} missing maxLength assignment on ${entry.target} in ${entry.fn} using ${entry.constant}`,
      );
    }
  }

  // Tool schemas: maxLength properties in the extension files must use their shared constant.
  for (const entry of SCHEMA_LIMITS) {
    const sourceFile = byRepoPath.get(entry.file);
    if (sourceFile === undefined) {
      violations.push(`${entry.file} is missing`);
      continue;
    }
    let found = false;
    const visit = (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === entry.property
      ) {
        for (const maxLength of findNestedPropertyAssignments(node.initializer, 'maxLength')) {
          found = true;
          const canonical = ts.isIdentifier(maxLength.initializer)
            ? resolveAtPath(entry.file, maxLength.initializer.text)
            : null;
          if (canonical !== entry.constant) {
            addViolation(
              entry.file,
              lineOf(sourceFile, maxLength),
              `${entry.property} schema maxLength uses ${referenceExpressionText(maxLength.initializer)}; expected ${entry.constant}`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    if (!found) {
      violations.push(
        `${entry.file} ${entry.property} schema is missing maxLength: ${entry.constant}`,
      );
    }
  }

  // Shared validators and bridge/worker parsers must reference the agreed constants.
  for (const group of [
    { label: 'shared validation', entries: SHARED_VALIDATION_LIMITS },
    { label: 'parser', entries: PARSER_LIMITS },
  ]) {
    for (const entry of group.entries) {
      const sourceFile = byRepoPath.get(entry.file);
      if (sourceFile === undefined) {
        violations.push(`${entry.file} is missing`);
        continue;
      }
      const declarations = collectFunctionDeclarations(sourceFile);
      const declaration = declarations.get(entry.fn);
      if (declaration === undefined) {
        violations.push(`${entry.file} ${entry.fn} is missing`);
        continue;
      }
      const referenced = collectReferencedIdentifiers(declaration);
      const resolvedNames = new Set(
        [...referenced]
          .map((name) => resolveAtPath(entry.file, name))
          .filter((name) => name !== null),
      );
      for (const constant of entry.constants) {
        if (!resolvedNames.has(constant)) {
          addViolation(
            entry.file,
            lineOf(sourceFile, declaration),
            `${group.label} ${entry.fn} must use shared constant ${constant}`,
          );
        }
      }
    }
  }

  // No hardcoded numeric length caps or local MAX_* limit constants in shared validation/parsers.
  for (const repoFile of NO_NUMERIC_LENGTH_CAPS_FILES) {
    const sourceFile = byRepoPath.get(repoFile);
    if (sourceFile === undefined) {
      continue;
    }
    const visit = (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        /MAX_.*LENGTH/u.test(node.name.text) &&
        !isExportedVariableDeclaration(node)
      ) {
        addViolation(
          repoFile,
          lineOf(sourceFile, node),
          `local limit constant ${node.name.text} should live in its shared validation module`,
        );
      }
      if (
        ts.isBinaryExpression(node) &&
        [
          ts.SyntaxKind.GreaterThanToken,
          ts.SyntaxKind.GreaterThanEqualsToken,
          ts.SyntaxKind.LessThanToken,
          ts.SyntaxKind.LessThanEqualsToken,
        ].includes(node.operatorToken.kind)
      ) {
        const sides = [node.left, node.right];
        const lengthSide = sides.find(
          (side) => ts.isPropertyAccessExpression(side) && side.name.text === 'length',
        );
        if (lengthSide !== undefined) {
          const other = lengthSide === node.left ? node.right : node.left;
          const literal = numericValue(other);
          if (literal !== null && literal > 0) {
            addViolation(
              repoFile,
              lineOf(sourceFile, node),
              `hardcoded length cap ${String(literal)}; compare against a shared *_MAX_LENGTH constant`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return {
    violations,
    constants: Object.fromEntries(
      [...constants.entries()].map(([name, info]) => [name, info.value]),
    ),
    rendererLimitCount: matchedRenderer.size,
    schemaLimitCount: SCHEMA_LIMITS.length,
  };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { violations, rendererLimitCount, schemaLimitCount } = checkInputLimits();
  if (violations.length > 0) {
    console.error('Input limit drift between shared constants, schemas, parsers and renderer:');
    for (const violation of violations) {
      console.error(`  ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `Input limits aligned: ${String(rendererLimitCount)} renderer maxLength inputs and ${String(schemaLimitCount)} schema fields match their shared constants; bridge, worker protocol and validators agree.`,
  );
}

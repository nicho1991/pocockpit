import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');
const GLOSSARY_PATH = join(ROOT, 'GLOSSARY.md');

// Machine-checkable subset of GLOSSARY.md `_Avoid_` entries: unambiguous terms
// that never appear in a legitimate non-domain sense in this codebase. Each
// term must be listed under `_Avoid_` in GLOSSARY.md, and must not appear in
// any `src/` identifier or string/template literal (comments are skipped).
// Context-dependent avoided words ("chat", "thread", "attachment", "folder",
// "panel", ...) cannot be decided mechanically and stay review judgement.
const CHECKED_TERMS = ['sandbox link', 'sandbox binding', 'dangling'];

// Ticket #62 approved these Terminate confirmation strings verbatim, including
// their "Sandbox link" wording. GLOSSARY.md records that sanctioned exception;
// new copy and identifiers must say "Sandbox Attachment".
const APPROVED_EXCEPTIONS = [
  {
    file: 'src/shared/sandbox-terminate.ts',
    value: 'Removes the stale Sandbox link. No container exists to stop. This cannot be undone.',
  },
  {
    file: 'src/shared/sandbox-terminate.ts',
    value: 'Removes the Sandbox link from \u201c',
  },
];

function listSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      files.push(path);
    }
  }
  return files;
}

function repoPath(file) {
  return relative(ROOT, file).split(sep).join('/');
}

function avoidedTerms() {
  const terms = [];
  for (const line of readFileSync(GLOSSARY_PATH, 'utf8').split(/\r?\n/u)) {
    const match = /_Avoid_:\s*(.*)$/u.exec(line);
    if (match === null) {
      continue;
    }
    for (const entry of (match[1] ?? '').split(',')) {
      const term = entry.trim().toLowerCase().replace(/\s+/gu, ' ');
      if (term.length > 0) {
        terms.push(term);
      }
    }
  }
  return terms;
}

function termWords(term) {
  return term.split(' ').filter((word) => word.length > 0);
}

function tokenWords(text) {
  return text
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 0);
}

function containsWordSequence(words, wanted) {
  for (let start = 0; start + wanted.length <= words.length; start += 1) {
    if (wanted.every((word, offset) => words[start + offset] === word)) {
      return true;
    }
  }
  return false;
}

function containsTerm(words, term) {
  return containsWordSequence(words, termWords(term));
}

function isListedInGlossary(avoided, term) {
  return avoided.some((entry) => containsTerm(tokenWords(entry), term));
}

function lineAndColumn(sourceFile, position) {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(position);
  return { line: line + 1, column: character + 1 };
}

function scannedText(node) {
  if (ts.isIdentifier(node)) {
    return { kind: 'identifier', value: node.text };
  }
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  ) {
    return { kind: 'literal', value: node.text };
  }
  return null;
}

function scanFile(file, usedExceptions) {
  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const path = repoPath(file);
  const violations = [];
  const visit = (node) => {
    const scanned = scannedText(node);
    if (scanned !== null) {
      const words = tokenWords(scanned.value);
      const matched = CHECKED_TERMS.filter((term) => containsTerm(words, term));
      if (matched.length > 0) {
        const exception = APPROVED_EXCEPTIONS.find(
          (entry) => entry.file === path && entry.value === scanned.value,
        );
        if (exception === undefined) {
          const { line, column } = lineAndColumn(sourceFile, node.getStart(sourceFile));
          violations.push({
            file: path,
            line,
            column,
            kind: scanned.kind,
            value: scanned.value,
            terms: matched,
          });
        } else {
          usedExceptions.add(`${exception.file}: ${exception.value}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

export function checkGlossaryVocabulary() {
  const avoided = avoidedTerms();
  const missingTerms = CHECKED_TERMS.filter((term) => !isListedInGlossary(avoided, term));
  const files = listSourceFiles(SRC_DIR);
  const usedExceptions = new Set();
  const violations = [];
  for (const file of files) {
    violations.push(...scanFile(file, usedExceptions));
  }
  const staleExceptions = APPROVED_EXCEPTIONS.map(
    (entry) => `${entry.file}: ${entry.value}`,
  ).filter((key) => !usedExceptions.has(key));
  return { missingTerms, violations, staleExceptions, scannedFiles: files.length };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { missingTerms, violations, staleExceptions, scannedFiles } = checkGlossaryVocabulary();
  if (missingTerms.length > 0) {
    console.error('GLOSSARY.md must list these terms under an _Avoid_ entry:');
    for (const term of missingTerms) {
      console.error(`  ${term}`);
    }
  }
  if (violations.length > 0) {
    console.error('Avoided glossary vocabulary in src/:');
    for (const violation of violations) {
      for (const term of violation.terms) {
        console.error(
          `  ${violation.file}:${String(violation.line)}:${String(violation.column)} avoided term "${term}" in ${violation.kind}: ${violation.value}`,
        );
      }
    }
  }
  if (staleExceptions.length > 0) {
    console.error('Approved exceptions that no longer match any src/ string (drop them):');
    for (const key of staleExceptions) {
      console.error(`  ${key}`);
    }
  }
  if (missingTerms.length > 0 || violations.length > 0 || staleExceptions.length > 0) {
    process.exit(1);
  }
  console.log(
    `Glossary vocabulary clean: checked ${CHECKED_TERMS.join(', ')} across ${String(scannedFiles)} src/ files (${String(APPROVED_EXCEPTIONS.length)} approved exceptions). Other _Avoid_ words stay review judgement.`,
  );
}

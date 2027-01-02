import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');
const GLOSSARY_PATH = join(ROOT, 'GLOSSARY.md');

// Machine-checkable subset of GLOSSARY.md `_Avoid_`; context-dependent words stay review judgement.
const CHECKED_TERMS = ['sandbox link', 'sandbox binding', 'dangling', 'project root'];

// Completed renames from GLOSSARY.md `_Avoid_` entries: retired phrasing -> settled term.
// Multi-word retired phrases are matched only in string/template text (camelCase ids such as
// questionsTab stay valid); single-word retired terms also match identifiers.
export const RETIRED_TERMS = new Map([
  ['questions tab', 'Feedback Tab'],
  ['questions panel', 'Feedback Tab'],
  ['reviews tab', 'Feedback Tab'],
  ['interview tab', 'Feedback Tab'],
  ['retro form', 'Retro'],
  ['retro questionnaire', 'Retro'],
  ['retro card', 'Retro'],
  ['retro question', 'Retro Item'],
  ['retro candidate', 'Retro Item'],
  ['action item', 'Retro Item'],
  ['retro report', 'Retro Handoff'],
  ['retro summary', 'Retro Handoff'],
  ['retro notes', 'Retro Handoff'],
  ['health tab', 'Footprint Tab'],
  ['storage tab', 'Footprint Tab'],
  ['cleanup tab', 'Footprint Tab'],
  ['notes tab', 'Project Tab'],
  ['overview tab', 'Project Tab'],
  ['project dashboard', 'Project Overview'],
  ['project home', 'Project Overview'],
  ['new session placeholder', 'Draft Session'],
  ['empty session', 'Draft Session'],
  ['settings modal', 'Settings'],
  ['settings dialog', 'Settings'],
  ['settings panel', 'Settings'],
  ['workspace health', 'Footprint'],
  ['computer health', 'Footprint'],
  ['chat log', 'Conversation'],
  ['chat tab', 'Conversation Tab'],
  ['transcript tab', 'Conversation Tab'],
  ['messages tab', 'Conversation Tab'],
  ['chat message', 'Conversation Message'],
  ['agent reply', 'Conversation Message'],
  ['bot message', 'Conversation Message'],
  ['feature branch', 'Project Branch'],
  ['integration branch', 'Project Branch'],
  ['project slug', 'Project Branch'],
  ['feature PR', 'Project Pull Request'],
  ['integration PR', 'Project Pull Request'],
  ['project PR', 'Project Pull Request'],
  ['child PR', 'Slice PR'],
  ['sub-PR', 'Slice PR'],
  ['project status', 'Project TLDR'],
  ['project progress', 'Project TLDR'],
  ['catch-up summary', 'Project TLDR'],
  ['scratchpad', 'Project Note'],
  ['project description', 'Project Note'],
  ['deleted session', 'Archived Session'],
  ['closed session', 'Archived Session'],
  ['deleted project', 'Archived Project'],
  ['closed project', 'Archived Project'],
  ['archive view', 'Archived Projects Page'],
  ['archived projects dialog', 'Archived Projects Page'],
  ['archived project modal', 'Archived Project Page'],
  ['project creation dialog', 'New Project'],
  ['new project modal', 'New Project'],
  ['project wizard', 'New Project'],
  ['inline project creation', 'New Project'],
  ['expired questionnaire', 'Stale Questionnaire'],
  ['cancelled form', 'Stale Questionnaire'],
  ['cancelled questionnaire', 'Dismissed Questionnaire'],
  ['open questionnaire', 'Pending Questionnaire'],
  ['waiting questionnaire', 'Pending Questionnaire'],
  ['waiting retro', 'Pending Retro'],
  ['completed retro', 'Submitted Retro'],
  ['finished retro', 'Submitted Retro'],
  ['answered retro', 'Submitted Retro'],
  ['retried retro', 'Redone Retro'],
  ['expired retro', 'Stale Retro'],
  ['user item', 'Retro Addition'],
  ['custom question', 'Retro Addition'],
  ['added question', 'Retro Addition'],
]);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function retiredPhrasePattern(term) {
  const words = termWords(term).map(escapeRegExp);
  return new RegExp(`(?<![a-z0-9])${words.join('\\s+')}(?![a-z0-9])`, 'iu');
}

let retiredPatternCache = null;

function retiredPatterns() {
  if (retiredPatternCache === null) {
    retiredPatternCache = new Map(
      [...RETIRED_TERMS.keys()].map((term) => [term, retiredPhrasePattern(term)]),
    );
  }
  return retiredPatternCache;
}

function retiredMatches(unit) {
  const patterns = retiredPatterns();
  const hits = [];
  for (const [term, replacement] of RETIRED_TERMS) {
    const isPhrase = term.includes(' ');
    const matched =
      unit.kind === 'identifier'
        ? !isPhrase && unit.value.toLowerCase() === term
        : patterns.get(term).test(unit.segments.join(' '));
    if (matched) {
      hits.push({ retired: term, replacement });
    }
  }
  return hits;
}

// Substituted for every `${...}` hole so an exemption matches the whole template, not just its head.
const TEMPLATE_HOLE = '${}';

// Approved ticket #62 Terminate confirmation copy, verbatim; all new copy says "Sandbox Attachment".
const APPROVED_EXCEPTIONS = [
  {
    file: 'src/shared/sandbox-terminate.ts',
    value: 'Removes the stale Sandbox link. No container exists to stop. This cannot be undone.',
  },
  {
    file: 'src/shared/sandbox-terminate.ts',
    value: `Removes the Sandbox link from \u201c${TEMPLATE_HOLE}\u201d. No container exists to stop. This cannot be undone.`,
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

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

function avoidedTerms(glossaryPath) {
  const terms = [];
  for (const line of readFileSync(glossaryPath, 'utf8').split(/\r?\n/u)) {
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

function templatePattern(node) {
  const segments = node.templateSpans.map((span) => span.literal.text);
  return `${node.head.text}${TEMPLATE_HOLE}${segments.join(TEMPLATE_HOLE)}`;
}

function templateSegmentTexts(node) {
  return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
}

// Only identifiers, string literals, and whole templates are scanned; comments never are.
function scannedUnits(node) {
  if (ts.isIdentifier(node)) {
    return [{ kind: 'identifier', value: node.text, segments: [node.text] }];
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [{ kind: 'literal', value: node.text, segments: [node.text] }];
  }
  if (ts.isTemplateExpression(node)) {
    return [
      { kind: 'template', value: templatePattern(node), segments: templateSegmentTexts(node) },
    ];
  }
  return [];
}

function scanFile(rootDir, file, exceptions, usedExceptions) {
  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const path = repoPath(rootDir, file);
  const violations = [];
  const retiredViolations = [];
  const visit = (node) => {
    for (const unit of scannedUnits(node)) {
      const retiredHits = retiredMatches(unit);
      if (retiredHits.length > 0) {
        const { line, column } = lineAndColumn(sourceFile, node.getStart(sourceFile));
        for (const hit of retiredHits) {
          retiredViolations.push({
            file: path,
            line,
            column,
            kind: unit.kind,
            value: unit.value,
            ...hit,
          });
        }
      }
      const matched = CHECKED_TERMS.filter((term) =>
        unit.segments.some((segment) => containsTerm(tokenWords(segment), term)),
      );
      if (matched.length === 0) {
        continue;
      }
      const exception = exceptions.find(
        (entry) => entry.file === path && entry.value === unit.value,
      );
      if (exception === undefined) {
        const { line, column } = lineAndColumn(sourceFile, node.getStart(sourceFile));
        violations.push({
          file: path,
          line,
          column,
          kind: unit.kind,
          value: unit.value,
          terms: matched,
        });
      } else {
        usedExceptions.add(`${exception.file}: ${exception.value}`);
      }
    }
    if (ts.isTemplateExpression(node)) {
      for (const span of node.templateSpans) {
        visit(span.expression);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { violations, retiredViolations };
}

export function checkGlossaryVocabulary(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const srcDir = options.srcDir ?? SRC_DIR;
  const glossaryPath = options.glossaryPath ?? GLOSSARY_PATH;
  const exceptions = options.approvedExceptions ?? APPROVED_EXCEPTIONS;
  const avoided = avoidedTerms(glossaryPath);
  const missingTerms = CHECKED_TERMS.filter((term) => !isListedInGlossary(avoided, term));
  const files = listSourceFiles(srcDir);
  const usedExceptions = new Set();
  const violations = [];
  const retiredViolations = [];
  for (const file of files) {
    const scanned = scanFile(rootDir, file, exceptions, usedExceptions);
    violations.push(...scanned.violations);
    retiredViolations.push(...scanned.retiredViolations);
  }
  const staleExceptions = exceptions
    .map((entry) => `${entry.file}: ${entry.value}`)
    .filter((key) => !usedExceptions.has(key));
  return {
    missingTerms,
    violations,
    retiredViolations,
    staleExceptions,
    scannedFiles: files.length,
    exceptions,
  };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { missingTerms, violations, retiredViolations, staleExceptions, scannedFiles, exceptions } =
    checkGlossaryVocabulary();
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
  if (retiredViolations.length > 0) {
    console.error('Retired vocabulary in src/ (use the current term instead):');
    for (const violation of retiredViolations) {
      console.error(
        `  ${violation.file}:${String(violation.line)}:${String(violation.column)} retired term "${violation.retired}" -> "${violation.replacement}" in ${violation.kind}: ${violation.value}`,
      );
    }
  }
  if (staleExceptions.length > 0) {
    console.error('Approved exceptions that no longer match any src/ string (drop them):');
    for (const key of staleExceptions) {
      console.error(`  ${key}`);
    }
  }
  if (
    missingTerms.length > 0 ||
    violations.length > 0 ||
    retiredViolations.length > 0 ||
    staleExceptions.length > 0
  ) {
    process.exit(1);
  }
  console.log(
    `Glossary vocabulary clean: checked ${CHECKED_TERMS.join(', ')} and ${String(RETIRED_TERMS.size)} retired-term renames across ${String(scannedFiles)} src/ files (${String(exceptions.length)} approved exceptions). Other _Avoid_ words stay review judgement.`,
  );
}

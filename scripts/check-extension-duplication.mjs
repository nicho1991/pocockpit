import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

// Verbatim copies between extension modules hide shared helpers; 15 normalized lines is the floor.
export const MIN_DUPLICATE_LINES = 15;

// Shared row helper stays in scope so a copied transcript row is caught against its source.
const EXTRA_SCANNED_FILES = ['src/main/quiet-transcript-row.ts'];

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

function listExtensionFiles(rootDir, srcDir) {
  const mainDir = join(srcDir, 'main');
  const files = [];
  for (const entry of readdirSync(mainDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('-extension.ts')) {
      files.push(join(mainDir, entry.name));
    }
  }
  for (const relativePath of EXTRA_SCANNED_FILES) {
    files.push(join(rootDir, relativePath));
  }
  return files.sort((a, b) => repoPath(rootDir, a).localeCompare(repoPath(rootDir, b)));
}

// Blank lines, comments and formatting do not make a copy unique.
function normalizeLines(text) {
  const lines = [];
  let inBlockComment = false;
  const rawLines = text.split(/\r?\n/u);
  for (let index = 0; index < rawLines.length; index += 1) {
    let line = rawLines[index];
    if (inBlockComment) {
      const end = line.indexOf('*/');
      if (end === -1) {
        continue;
      }
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    for (;;) {
      const start = line.indexOf('/*');
      if (start === -1) {
        break;
      }
      const end = line.indexOf('*/', start + 2);
      if (end === -1) {
        line = line.slice(0, start);
        inBlockComment = true;
        break;
      }
      line = `${line.slice(0, start)} ${line.slice(end + 2)}`;
    }
    const trimmed = line.trim();
    if (
      trimmed.length === 0 ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('*/')
    ) {
      continue;
    }
    lines.push({ text: trimmed.replace(/\s+/gu, ' '), line: index + 1 });
  }
  return lines;
}

export function findDuplicateBlocks(files, options = {}) {
  const minLines = options.minLines ?? MIN_DUPLICATE_LINES;
  const entries = files
    .map((file) => ({ path: file.path, lines: normalizeLines(file.text) }))
    .filter((entry) => entry.lines.length >= minLines);
  const index = new Map();
  for (let fileIndex = 0; fileIndex < entries.length; fileIndex += 1) {
    const entry = entries[fileIndex];
    for (let start = 0; start + minLines <= entry.lines.length; start += 1) {
      const key = entry.lines
        .slice(start, start + minLines)
        .map((line) => line.text)
        .join('\n');
      const bucket = index.get(key);
      if (bucket === undefined) {
        index.set(key, [{ fileIndex, start }]);
      } else {
        bucket.push({ fileIndex, start });
      }
    }
  }

  const candidates = [];
  for (const bucket of index.values()) {
    if (bucket.length < 2) {
      continue;
    }
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i];
        const b = bucket[j];
        if (a.fileIndex === b.fileIndex && a.start === b.start) {
          continue;
        }
        candidates.push([a, b]);
      }
    }
  }

  const ordered = candidates
    .map(([a, b]) => {
      const left = entries[a.fileIndex].path.localeCompare(entries[b.fileIndex].path);
      return left < 0 || (left === 0 && a.start <= b.start) ? [a, b] : [b, a];
    })
    .sort((first, second) => {
      const byPath = entries[first[0].fileIndex].path.localeCompare(
        entries[second[0].fileIndex].path,
      );
      if (byPath !== 0) {
        return byPath;
      }
      if (first[0].start !== second[0].start) {
        return first[0].start - second[0].start;
      }
      const secondPath = entries[first[1].fileIndex].path.localeCompare(
        entries[second[1].fileIndex].path,
      );
      if (secondPath !== 0) {
        return secondPath;
      }
      return first[1].start - second[1].start;
    });

  const seen = new Set();
  const duplicates = [];
  for (const [first, second] of ordered) {
    const firstLines = entries[first.fileIndex].lines;
    const secondLines = entries[second.fileIndex].lines;
    let startA = first.start;
    let startB = second.start;
    while (
      startA > 0 &&
      startB > 0 &&
      firstLines[startA - 1].text === secondLines[startB - 1].text
    ) {
      startA -= 1;
      startB -= 1;
    }
    let endA = first.start + minLines;
    let endB = second.start + minLines;
    while (
      endA < firstLines.length &&
      endB < secondLines.length &&
      firstLines[endA].text === secondLines[endB].text
    ) {
      endA += 1;
      endB += 1;
    }
    const lineCount = endA - startA;
    if (lineCount < minLines) {
      continue;
    }
    const pathA = entries[first.fileIndex].path;
    const pathB = entries[second.fileIndex].path;
    const key = `${pathA}:${String(firstLines[startA].line)}|${pathB}:${String(secondLines[startB].line)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    duplicates.push({
      a: { file: pathA, line: firstLines[startA].line },
      b: { file: pathB, line: secondLines[startB].line },
      lineCount,
    });
  }
  return duplicates;
}

export function checkExtensionDuplication(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const srcDir = options.srcDir ?? SRC_DIR;
  const files = listExtensionFiles(rootDir, srcDir).map((file) => ({
    path: repoPath(rootDir, file),
    text: readFileSync(file, 'utf8'),
  }));
  const duplicates = findDuplicateBlocks(files, options);
  return { duplicates, scannedFiles: files.map((file) => file.path) };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { duplicates, scannedFiles } = checkExtensionDuplication();
  if (duplicates.length > 0) {
    console.error('Duplicated code blocks across src/main/*-extension.ts:');
    for (const duplicate of duplicates) {
      console.error(
        `  ${duplicate.a.file}:${String(duplicate.a.line)} duplicates ${duplicate.b.file}:${String(duplicate.b.line)} (${String(duplicate.lineCount)} normalized lines)`,
      );
    }
    console.error('Extract the shared block into a helper module instead of copying it.');
    process.exit(1);
  }
  console.log(
    `Extension duplication clean: scanned ${String(scannedFiles.length)} files with no duplicate blocks of ${String(MIN_DUPLICATE_LINES)}+ normalized lines.`,
  );
}

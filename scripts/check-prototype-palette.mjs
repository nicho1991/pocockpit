import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Workspace prototyping rule (docs/agents/prototyping.md): prototypes are
// throwaway HTML, but their colors must reuse the app stylesheet palette so the
// prototype answers the design question with the real product look.
const COLOR_PATTERN =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-fA-F])|\b(?:rgba?|hsla?)\([^)]*\)/giu;

const STYLE_BLOCK_PATTERN = /<style\b[^>]*>([\s\S]*?)<\/style>/giu;
const STYLE_ATTRIBUTE_PATTERN = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function canonicalComponent(token, { alpha = false } = {}) {
  const lower = token.trim().toLowerCase();
  if (lower.endsWith('%')) {
    const value = Number(lower.slice(0, -1));
    if (!Number.isFinite(value)) {
      return null;
    }
    return alpha ? formatNumber(value / 100) : `${formatNumber(value)}%`;
  }
  if (lower.endsWith('deg')) {
    return formatNumber(Number(lower.slice(0, -3)));
  }
  return formatNumber(Number(lower));
}

function normalizeHex(literal) {
  let hex = literal.toLowerCase();
  if (hex.length === 4 || hex.length === 5) {
    hex = `#${[...hex.slice(1)].map((digit) => `${digit}${digit}`).join('')}`;
  }
  if (hex.length === 9 && hex.endsWith('ff')) {
    hex = hex.slice(0, 7);
  }
  return hex;
}

export function normalizeColor(literal) {
  const raw = literal.trim();
  if (raw.startsWith('#')) {
    return normalizeHex(raw);
  }
  const match = /^(rgba?|hsla?)\((.*)\)$/isu.exec(raw);
  if (match === null) {
    return null;
  }
  const fn = (match[1] ?? '').toLowerCase();
  const base = fn.startsWith('rgb') ? 'rgb' : 'hsl';
  const parts = (match[2] ?? '')
    .trim()
    .split(/[\s,/]+/u)
    .filter((part) => part.length > 0);
  if (parts.length !== 3 && parts.length !== 4) {
    return null;
  }
  const channels = parts.slice(0, 3).map((part) => canonicalComponent(part));
  if (channels.some((channel) => channel === null)) {
    return null;
  }
  if (parts.length === 4) {
    const alpha = canonicalComponent(parts[3], { alpha: true });
    if (alpha === null) {
      return null;
    }
    if (alpha === '1') {
      return `${base}(${channels.join(',')})`;
    }
    return `${base === 'rgb' ? 'rgba' : 'hsla'}(${channels.join(',')},${alpha})`;
  }
  return `${base}(${channels.join(',')})`;
}

function allowedColorsFromCss(cssText) {
  const allowed = new Set();
  for (const match of cssText.matchAll(COLOR_PATTERN)) {
    const normalized = normalizeColor(match[0]);
    if (normalized !== null) {
      allowed.add(normalized);
    }
  }
  return allowed;
}

function isInsideRanges(index, ranges) {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function cssSegments(html) {
  const segments = [];
  const styleRanges = [];
  for (const match of html.matchAll(STYLE_BLOCK_PATTERN)) {
    const content = match[1] ?? '';
    const offset = match.index + match[0].indexOf('>') + 1;
    segments.push({ text: content, start: offset });
    styleRanges.push([match.index, match.index + match[0].length]);
  }
  for (const match of html.matchAll(STYLE_ATTRIBUTE_PATTERN)) {
    if (isInsideRanges(match.index, styleRanges)) {
      continue;
    }
    const content = match[1] ?? match[2] ?? '';
    const start = match.index + match[0].length - 1 - content.length;
    segments.push({ text: content, start });
  }
  return segments;
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1;
    }
  }
  return line;
}

function listHtmlFiles(directory) {
  if (!existsSync(directory)) {
    return [];
  }
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listHtmlFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(path);
    }
  }
  return files.sort();
}

function repoPath(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

export function checkPrototypePalette(options = {}) {
  const rootDir = options.rootDir ?? ROOT;
  const prototypeDir = options.prototypeDir ?? join(rootDir, 'prototype');
  const styleCssPath = options.styleCssPath ?? join(rootDir, 'src', 'renderer', 'style.css');
  const allowed = allowedColorsFromCss(readFileSync(styleCssPath, 'utf8'));
  const files = listHtmlFiles(prototypeDir);
  const violations = [];
  for (const file of files) {
    const html = readFileSync(file, 'utf8');
    const path = repoPath(rootDir, file);
    for (const segment of cssSegments(html)) {
      for (const match of segment.text.matchAll(COLOR_PATTERN)) {
        const normalized = normalizeColor(match[0]);
        if (normalized === null || allowed.has(normalized)) {
          continue;
        }
        violations.push({
          file: path,
          line: lineNumberAt(html, segment.start + match.index),
          value: match[0],
          normalized,
        });
      }
    }
  }
  return {
    violations,
    scannedFiles: files.length,
    allowedColors: [...allowed].sort(),
  };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { violations, scannedFiles, allowedColors } = checkPrototypePalette();
  if (violations.length > 0) {
    console.error('Prototype colors must come from src/renderer/style.css:');
    for (const violation of violations) {
      console.error(
        `  ${violation.file}:${String(violation.line)}: ${violation.value} (normalizes to ${violation.normalized}) is not in src/renderer/style.css`,
      );
    }
    process.exit(1);
  }
  if (scannedFiles === 0) {
    console.log(
      `Prototype palette clean: no prototype/**/*.html files found (${String(allowedColors.length)} stylesheet colors allowed).`,
    );
  } else {
    console.log(
      `Prototype palette clean: ${String(scannedFiles)} prototype HTML files use only the ${String(allowedColors.length)} colors in src/renderer/style.css.`,
    );
  }
}

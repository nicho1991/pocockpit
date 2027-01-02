export const PROJECT_TLDR_MAX_WORDS = 40;

export interface ProjectTldrRecord {
  readonly paragraph: string | null;
}

export interface ProjectTldrView {
  readonly state: 'ready' | 'missing';
  readonly heading: string;
  readonly paragraph: string | null;
  readonly placeholder: string | null;
  readonly showBand: boolean;
}

const PROJECT_TLDR_HEADING = 'TL;DR';
const PROJECT_TLDR_MISSING = 'No TL;DR yet.';

export function normalizeProjectTldrParagraph(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function projectHasTldr(project: {
  readonly hasTldr?: boolean;
  readonly tldr?: ProjectTldrRecord;
}): boolean {
  if (typeof project.hasTldr === 'boolean') {
    return project.hasTldr;
  }
  return normalizeProjectTldrParagraph(project.tldr?.paragraph) !== null;
}

function storedParagraph(record: ProjectTldrRecord | null | undefined): string | null {
  return normalizeProjectTldrParagraph(record?.paragraph);
}

export function projectTldrView(record: ProjectTldrRecord | null | undefined): ProjectTldrView {
  const paragraph = storedParagraph(record);
  if (paragraph === null) {
    return {
      state: 'missing',
      heading: PROJECT_TLDR_HEADING,
      paragraph: null,
      placeholder: PROJECT_TLDR_MISSING,
      showBand: true,
    };
  }
  return {
    state: 'ready',
    heading: PROJECT_TLDR_HEADING,
    paragraph,
    placeholder: null,
    showBand: true,
  };
}

export function parseProjectTldrRecord(value: unknown): ProjectTldrRecord | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const rawParagraph = record['paragraph'];
  let paragraph: string | null;
  if (rawParagraph === undefined || rawParagraph === null) {
    paragraph = null;
  } else if (typeof rawParagraph === 'string') {
    paragraph = normalizeProjectTldrParagraph(rawParagraph);
  } else {
    return undefined;
  }
  return { paragraph };
}

const WORD_PATTERN = /[A-Za-z0-9]/u;
const MULTILINE_PATTERN = /[\r\n]/u;
const MARKDOWN_BLOCK_PATTERN = /^(?:#{1,6}\s|```|~~~|>\s?|[-*+]\s|\d+[.)]\s)/u;
const LABEL_WORD = "[A-Za-z][A-Za-z0-9;/&'-]*";
// Colon labels may be two words (TL;DR, Project TLDR); dash labels only one (Summary -).
const LABEL_PATTERN = new RegExp(
  `^(?:${LABEL_WORD}(?:\\s+${LABEL_WORD})?\\s*:\\s+\\S|${LABEL_WORD}\\s*[\\u2013\\u2014-]\\s+\\S)`,
  'u',
);
const BOLD_LABEL_PATTERN = /^\*\*|^__/u;

export function validateProjectTldrParagraph(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    MULTILINE_PATTERN.test(trimmed) ||
    MARKDOWN_BLOCK_PATTERN.test(trimmed) ||
    LABEL_PATTERN.test(trimmed) ||
    BOLD_LABEL_PATTERN.test(trimmed)
  ) {
    return null;
  }
  const wordCount = trimmed.split(/\s+/u).filter((token) => WORD_PATTERN.test(token)).length;
  if (wordCount < 1 || wordCount > PROJECT_TLDR_MAX_WORDS) {
    return null;
  }
  return trimmed;
}

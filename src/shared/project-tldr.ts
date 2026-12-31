import { pullRequestStatus } from './project-repos';
import type { ProjectReposSnapshot } from './project-repos';

export const PROJECT_TLDR_TARGET_MIN_WORDS = 25;
export const PROJECT_TLDR_TARGET_MAX_WORDS = 35;
export const PROJECT_TLDR_MAX_WORDS = 40;

export interface ProjectTldrRecord {
  readonly paragraph: string | null;
  readonly lastAttempt: 'succeeded' | 'failed';
}

export interface ProjectTldrView {
  readonly state: 'ready' | 'missing' | 'firstUpdate' | 'updating' | 'failedPrior';
  readonly heading: string;
  readonly paragraph: string | null;
  readonly placeholder: string | null;
  readonly status: 'updating' | 'failed' | null;
  readonly statusLabel: string | null;
  readonly showBand: boolean;
}

const PROJECT_TLDR_HEADING = 'TL;DR';
const PROJECT_TLDR_UPDATING = 'Updating TLDR…';
const PROJECT_TLDR_FAILED = "Couldn't update TLDR";
const PROJECT_TLDR_MISSING = 'No TL;DR yet.';

export function normalizeProjectTldrParagraph(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function storedParagraph(record: ProjectTldrRecord | null | undefined): string | null {
  return normalizeProjectTldrParagraph(record?.paragraph);
}

function statusView(
  status: 'updating' | 'failed',
): Pick<ProjectTldrView, 'status' | 'statusLabel'> {
  return {
    status,
    statusLabel: status === 'updating' ? PROJECT_TLDR_UPDATING : PROJECT_TLDR_FAILED,
  };
}

export function projectTldrView(
  record: ProjectTldrRecord | null | undefined,
  updating: boolean,
): ProjectTldrView {
  const paragraph = storedParagraph(record);
  if (paragraph === null) {
    if (updating) {
      return {
        state: 'firstUpdate',
        heading: PROJECT_TLDR_HEADING,
        paragraph: null,
        placeholder: null,
        ...statusView('updating'),
        showBand: false,
      };
    }
    return {
      state: 'missing',
      heading: PROJECT_TLDR_HEADING,
      paragraph: null,
      placeholder: PROJECT_TLDR_MISSING,
      status: null,
      statusLabel: null,
      showBand: true,
    };
  }
  if (updating) {
    return {
      state: 'updating',
      heading: PROJECT_TLDR_HEADING,
      paragraph,
      placeholder: null,
      ...statusView('updating'),
      showBand: true,
    };
  }
  if (record?.lastAttempt === 'failed') {
    return {
      state: 'failedPrior',
      heading: PROJECT_TLDR_HEADING,
      paragraph,
      placeholder: null,
      ...statusView('failed'),
      showBand: true,
    };
  }
  return {
    state: 'ready',
    heading: PROJECT_TLDR_HEADING,
    paragraph,
    placeholder: null,
    status: null,
    statusLabel: null,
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
  const lastAttempt = record['lastAttempt'];
  if (lastAttempt !== 'succeeded' && lastAttempt !== 'failed') {
    return undefined;
  }
  const rawParagraph = record['paragraph'];
  let paragraph: string | null;
  if (rawParagraph === undefined || rawParagraph === null) {
    paragraph = null;
  } else if (typeof rawParagraph === 'string') {
    paragraph = normalizeProjectTldrParagraph(rawParagraph);
  } else {
    return undefined;
  }
  return { paragraph, lastAttempt };
}

export interface ProjectTldrWriter {
  readonly token: number;
  readonly brief: string | null;
}

export interface ProjectTldrQueuedFollowUp {
  readonly brief: string | null;
}

export interface ProjectTldrCoordinatorState {
  readonly record: ProjectTldrRecord | null;
  readonly active: ProjectTldrWriter | null;
  readonly queued: ProjectTldrQueuedFollowUp | null;
  readonly nextToken: number;
}

export interface ProjectTldrCoordinatorTransition {
  readonly state: ProjectTldrCoordinatorState;
  readonly started: ProjectTldrWriter | null;
  readonly recordChanged: boolean;
}

export type ProjectTldrWriterOutcome =
  | {
      readonly token: number;
      readonly outcome: 'succeeded';
      readonly paragraph: string;
    }
  | { readonly token: number; readonly outcome: 'failed' };

export interface ProjectTldrTurnReport {
  readonly materialChange: boolean;
  readonly brief?: string;
}

export interface ProjectTldrRefreshRequest {
  readonly brief: string | null;
}

export interface ProjectTldrWriterPromptInput {
  readonly projectName: string;
  readonly directory: string | null;
  readonly branch: string | null;
  readonly note: string;
  readonly existingTldr: string | null;
  readonly brief: string | null;
  readonly repos: ProjectReposSnapshot | null;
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

function normalizeBriefValue(brief: string | null | undefined): string | null {
  return normalizeProjectTldrParagraph(brief);
}

function sameRecord(a: ProjectTldrRecord | null, b: ProjectTldrRecord | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.paragraph === b.paragraph && a.lastAttempt === b.lastAttempt;
}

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

export function idleProjectTldrCoordinatorState(
  record: ProjectTldrRecord | null = null,
): ProjectTldrCoordinatorState {
  return { record, active: null, queued: null, nextToken: 1 };
}

export function requestProjectTldrRefresh(
  state: ProjectTldrCoordinatorState,
  brief?: string | null,
): ProjectTldrCoordinatorTransition {
  const normalizedBrief = normalizeBriefValue(brief);
  if (state.active === null) {
    const started: ProjectTldrWriter = {
      token: state.nextToken,
      brief: normalizedBrief,
    };
    return {
      state: {
        ...state,
        active: started,
        nextToken: state.nextToken + 1,
      },
      started,
      recordChanged: false,
    };
  }
  return {
    state: {
      ...state,
      queued: { brief: normalizedBrief },
    },
    started: null,
    recordChanged: false,
  };
}

export function settleProjectTldrWriter(
  state: ProjectTldrCoordinatorState,
  completion: ProjectTldrWriterOutcome,
): ProjectTldrCoordinatorTransition {
  if (state.active?.token !== completion.token) {
    return { state, started: null, recordChanged: false };
  }
  const record: ProjectTldrRecord =
    completion.outcome === 'succeeded'
      ? { paragraph: completion.paragraph, lastAttempt: 'succeeded' }
      : { paragraph: state.record?.paragraph ?? null, lastAttempt: 'failed' };
  const recordChanged = !sameRecord(state.record, record);
  if (state.queued === null) {
    return {
      state: { ...state, record, active: null, queued: null },
      started: null,
      recordChanged,
    };
  }
  const started: ProjectTldrWriter = {
    token: state.nextToken,
    brief: state.queued.brief,
  };
  return {
    state: {
      ...state,
      record,
      active: started,
      queued: null,
      nextToken: state.nextToken + 1,
    },
    started,
    recordChanged,
  };
}

export function cancelProjectTldr(state: ProjectTldrCoordinatorState): ProjectTldrCoordinatorState {
  if (state.active === null && state.queued === null) {
    return state;
  }
  return { ...state, active: null, queued: null };
}

function projectTldrNeedsRetry(record: ProjectTldrRecord | null | undefined): boolean {
  return storedParagraph(record) === null || record?.lastAttempt === 'failed';
}

export function projectTldrRefreshRequestForTurn(
  record: ProjectTldrRecord | null | undefined,
  report: ProjectTldrTurnReport,
): ProjectTldrRefreshRequest | null {
  if (!report.materialChange && !projectTldrNeedsRetry(record)) {
    return null;
  }
  return { brief: report.materialChange ? normalizeBriefValue(report.brief) : null };
}

function formatProjectReposForPrompt(repos: ProjectReposSnapshot | null): string {
  if (repos === null) {
    return 'Repository and Project Pull Request status unavailable.';
  }
  const lines: string[] = [];
  if (repos.repos.length === 0) {
    lines.push('No repositories discovered for the Project Directory.');
  }
  for (const repo of repos.repos) {
    if (repo.conflict) {
      lines.push(`- ${repo.name}: Project Branch conflict in this repo.`);
      continue;
    }
    if (repo.pullRequests.length === 0) {
      lines.push(`- ${repo.name}: no Project Pull Request yet.`);
      continue;
    }
    for (const pullRequest of repo.pullRequests) {
      const status = pullRequestStatus(pullRequest);
      lines.push(
        `- ${repo.name}: Project Pull Request #${String(pullRequest.number)} "${pullRequest.title}" (${status}, ${pullRequest.state}).`,
      );
    }
  }
  if (repos.pullRequestsUnavailable) {
    lines.push('Project Pull Request status unavailable for at least one repository.');
  }
  return lines.length > 0 ? lines.join('\n') : 'No repositories discovered.';
}

export function buildProjectTldrWriterPrompt(input: ProjectTldrWriterPromptInput): string {
  const note = input.note.trim().length > 0 ? input.note.trim() : 'No Project Note.';
  const existingTldr =
    input.existingTldr !== null && input.existingTldr.trim().length > 0
      ? input.existingTldr.trim()
      : 'No existing Project TLDR.';
  const brief =
    input.brief !== null && input.brief.trim().length > 0
      ? input.brief.trim()
      : 'No material-change brief.';
  return [
    'Write one plain present-tense paragraph for the Project TLDR of a Pocockpit Project.',
    `Target ${String(PROJECT_TLDR_TARGET_MIN_WORDS)}–${String(PROJECT_TLDR_TARGET_MAX_WORDS)} words; hard maximum ${String(PROJECT_TLDR_MAX_WORDS)} words.`,
    'Cover what the Project is, where it stands, and what is next or blocking.',
    'Write in the present tense.',
    'Return only the paragraph as plain text, with no heading, label, markdown, bullets, quotes, or multiple paragraphs.',
    'Answer in one response with no tools and make no Project mutations.',
    '',
    `Project name: ${input.projectName}`,
    `Project Directory: ${input.directory ?? 'not set'}`,
    `Project Branch: ${input.branch ?? 'not set'}`,
    'Project Note:',
    note,
    'Existing Project TLDR:',
    existingTldr,
    'Material-change brief:',
    brief,
    'Repository and Project Pull Request status:',
    formatProjectReposForPrompt(input.repos),
  ].join('\n');
}

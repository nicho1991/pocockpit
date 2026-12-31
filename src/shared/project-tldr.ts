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

function storedParagraph(record: ProjectTldrRecord | null | undefined): string | null {
  const paragraph = record?.paragraph;
  if (typeof paragraph !== 'string') {
    return null;
  }
  const trimmed = paragraph.trim();
  return trimmed.length > 0 ? trimmed : null;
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
    const trimmed = rawParagraph.trim();
    paragraph = trimmed.length > 0 ? trimmed : null;
  } else {
    return undefined;
  }
  return { paragraph, lastAttempt };
}

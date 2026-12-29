import type { SessionQueueState } from './queue';

export const SESSION_TITLE_MAX_LENGTH = 60;
export const SESSION_TITLE_FALLBACK = 'Untitled session';

export interface SessionSummary {
  readonly id: string;
  readonly path: string;
  readonly workingDirectory: string;
  readonly projectId: string | null;
  readonly title: string;
  readonly modifiedAt: string;
  readonly archived: boolean;
  readonly running?: boolean;
  readonly generating?: boolean;
  readonly unread?: boolean;
  readonly queue?: SessionQueueState;
  readonly error?: string;
}

export interface SessionTitleSource {
  readonly name?: string;
  readonly firstMessage?: string;
}

export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

export type SessionNameCheck =
  | { readonly status: 'valid'; readonly name: string }
  | { readonly status: 'empty' }
  | { readonly status: 'too-long' };

export function checkSessionName(value: string): SessionNameCheck {
  const normalized = collapseWhitespace(value);
  if (normalized.length === 0) {
    return { status: 'empty' };
  }
  if (normalized.length > SESSION_TITLE_MAX_LENGTH) {
    return { status: 'too-long' };
  }
  return { status: 'valid', name: normalized };
}

export function normalizeSessionName(value: string): string | null {
  const check = checkSessionName(value);
  return check.status === 'valid' ? check.name : null;
}

export function deriveSessionTitle(source: SessionTitleSource): string {
  const name = typeof source.name === 'string' ? collapseWhitespace(source.name) : '';
  if (name.length > 0) {
    return truncateTitle(name);
  }
  const firstMessage =
    typeof source.firstMessage === 'string' ? collapseWhitespace(source.firstMessage) : '';
  if (firstMessage.length === 0 || firstMessage === '(no messages)') {
    return SESSION_TITLE_FALLBACK;
  }
  return truncateTitle(firstMessage);
}

function truncateTitle(value: string): string {
  if (value.length <= SESSION_TITLE_MAX_LENGTH) {
    return value;
  }
  return `${value.slice(0, SESSION_TITLE_MAX_LENGTH - 1)}…`;
}

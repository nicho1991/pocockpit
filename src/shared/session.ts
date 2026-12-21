import type { SessionQueueState } from './queue';

export const SESSION_TITLE_MAX_LENGTH = 60;
export const SESSION_TITLE_FALLBACK = 'Untitled session';

export interface SessionSummary {
  readonly id: string;
  readonly path: string;
  readonly project: string;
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

export function deriveSessionTitle(source: SessionTitleSource): string {
  const name = typeof source.name === 'string' ? collapseWhitespace(source.name) : '';
  if (name.length > 0) {
    return name;
  }
  const firstMessage =
    typeof source.firstMessage === 'string' ? collapseWhitespace(source.firstMessage) : '';
  if (firstMessage.length === 0 || firstMessage === '(no messages)') {
    return SESSION_TITLE_FALLBACK;
  }
  if (firstMessage.length <= SESSION_TITLE_MAX_LENGTH) {
    return firstMessage;
  }
  return `${firstMessage.slice(0, SESSION_TITLE_MAX_LENGTH - 1)}…`;
}

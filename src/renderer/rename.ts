import {
  SESSION_TITLE_MAX_LENGTH,
  collapseWhitespace,
  normalizeSessionName,
} from '../shared/session';

export const RENAME_EMPTY_ERROR = 'Name can’t be empty.';
export const RENAME_FAILED_ERROR = 'Couldn’t rename session.';

export interface RenameDraftValidation {
  readonly normalized: string | null;
  readonly canSave: boolean;
  readonly error: string | null;
}

export function validateRenameDraft(draft: string): RenameDraftValidation {
  const normalized = normalizeSessionName(draft);
  const empty = collapseWhitespace(draft).length === 0;
  return {
    normalized,
    canSave: normalized !== null,
    error: empty ? RENAME_EMPTY_ERROR : null,
  };
}

export function renameCounterLabel(draft: string): string {
  return `${String(draft.length)} / ${String(SESSION_TITLE_MAX_LENGTH)}`;
}

export type RenameSubmission =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'submit'; readonly title: string };

export function resolveRenameSubmission(draft: string, currentTitle: string): RenameSubmission {
  const normalized = normalizeSessionName(draft);
  if (normalized === null) {
    return { kind: 'invalid' };
  }
  if (normalized === currentTitle) {
    return { kind: 'unchanged' };
  }
  return { kind: 'submit', title: normalized };
}

export function renameProjectName(path: string): string {
  if (path === '/') {
    return 'root';
  }
  const parts = path.split('/').filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? 'root';
}

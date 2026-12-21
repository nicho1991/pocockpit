import {
  SESSION_TITLE_MAX_LENGTH,
  checkSessionName,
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
  const check = checkSessionName(draft);
  if (check.status === 'valid') {
    return { normalized: check.name, canSave: true, error: null };
  }
  return {
    normalized: null,
    canSave: false,
    error: check.status === 'empty' ? RENAME_EMPTY_ERROR : null,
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

export function renameDismissAllowed(saving: boolean): boolean {
  return !saving;
}

export type RenameSaveOutcome = 'close' | 'error' | 'discard';

export function resolveRenameSaveOutcome(ok: boolean, targetAvailable: boolean): RenameSaveOutcome {
  if (ok) {
    return 'close';
  }
  return targetAvailable ? 'error' : 'discard';
}

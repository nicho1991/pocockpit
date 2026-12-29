import { PROJECT_NAME_MAX_LENGTH, normalizeProjectName } from '../shared/project';
import { collapseWhitespace } from '../shared/session';

export const NEW_PROJECT_PROVISIONAL_NAME = 'New Project';
export const PROJECT_NAME_EMPTY_ERROR = 'Enter a Project name.';
export const PROJECT_NAME_TOO_LONG_ERROR = 'Project name must be 60 characters or fewer.';
export const PROJECT_RENAME_FAILED_ERROR = 'Couldn’t rename Project.';

export interface ProjectNameValidation {
  readonly normalized: string | null;
  readonly canSave: boolean;
  readonly error: string | null;
}

export function validateProjectNameDraft(draft: string): ProjectNameValidation {
  const collapsed = collapseWhitespace(draft);
  if (collapsed.length === 0) {
    return { normalized: null, canSave: false, error: PROJECT_NAME_EMPTY_ERROR };
  }
  if (collapsed.length > PROJECT_NAME_MAX_LENGTH) {
    return { normalized: null, canSave: false, error: PROJECT_NAME_TOO_LONG_ERROR };
  }
  const normalized = normalizeProjectName(draft) ?? collapsed;
  return { normalized, canSave: true, error: null };
}

export function projectNameCounterLabel(draft: string): string {
  return `${String(collapseWhitespace(draft).length)}/${String(PROJECT_NAME_MAX_LENGTH)}`;
}

export function projectNameCounterOver(draft: string): boolean {
  return collapseWhitespace(draft).length > PROJECT_NAME_MAX_LENGTH;
}

export type ProjectRenameSubmission =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'submit'; readonly name: string };

export function resolveProjectRenameSubmission(
  draft: string,
  currentName: string,
): ProjectRenameSubmission {
  const validation = validateProjectNameDraft(draft);
  if (validation.normalized === null) {
    return { kind: 'invalid' };
  }
  if (validation.normalized === currentName) {
    return { kind: 'unchanged' };
  }
  return { kind: 'submit', name: validation.normalized };
}

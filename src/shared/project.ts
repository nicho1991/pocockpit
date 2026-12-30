import { collapseWhitespace } from './session';

export const PROJECT_NAME_MAX_LENGTH = 60;
export const UNGROUPED_PROJECT_NAME = 'Ungrouped';

export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

export interface ProjectRecord extends ProjectSummary {
  readonly notes: string;
}

type ProjectNameCheck =
  | { readonly status: 'valid'; readonly name: string }
  | { readonly status: 'empty' }
  | { readonly status: 'too-long' };

export function projectNameLength(value: string): number {
  return collapseWhitespace(value).length;
}

export function checkProjectName(value: string): ProjectNameCheck {
  const normalized = collapseWhitespace(value);
  if (normalized.length === 0) {
    return { status: 'empty' };
  }
  if (normalized.length > PROJECT_NAME_MAX_LENGTH) {
    return { status: 'too-long' };
  }
  return { status: 'valid', name: normalized };
}

export function normalizeProjectName(value: string): string | null {
  const check = checkProjectName(value);
  return check.status === 'valid' ? check.name : null;
}

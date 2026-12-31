import { collapseWhitespace } from './session';

export const PROJECT_NAME_MAX_LENGTH = 60;
export const UNGROUPED_PROJECT_NAME = 'Ungrouped';

export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly directory?: string | null;
  readonly branch?: string | null;
}

export interface ProjectRecord extends ProjectSummary {
  readonly notes: string;
  readonly directory: string | null;
  readonly branch: string | null;
  readonly initialRepoPaths: readonly string[];
}

export const PROJECT_DIRECTORY_INVALID_ERROR = 'Choose an existing directory.';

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

function normalizeProjectDirectory(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const collapsed = value.trim().replace(/\/+/gu, '/');
  if (collapsed.length === 0) {
    return null;
  }
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

export interface MoveCandidateProject {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly directory?: string | null;
}

export interface MoveToProjectSession {
  readonly workingDirectory: string;
  readonly projectId: string | null;
}

export interface MoveToProjectCandidate {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly allowed: boolean;
}

export interface MoveToProjectCompatibility {
  readonly projects: readonly MoveToProjectCandidate[];
  readonly ungroupedAllowed: true;
}

export function canMoveSessionToProject(
  project: MoveCandidateProject,
  workingDirectory: string,
): boolean {
  if (project.archived) {
    return false;
  }
  const directory = normalizeProjectDirectory(project.directory);
  const sessionDirectory = normalizeProjectDirectory(workingDirectory);
  return directory !== null && sessionDirectory !== null && directory === sessionDirectory;
}

export function moveToProjectCompatibility(
  projects: readonly MoveCandidateProject[],
  session: MoveToProjectSession,
): MoveToProjectCompatibility {
  const candidates: MoveToProjectCandidate[] = [];
  for (const project of projects) {
    if (project.archived) {
      continue;
    }
    const current = project.id === session.projectId;
    const allowed = canMoveSessionToProject(project, session.workingDirectory);
    // Legacy Projects without a directory are never move targets, but a grandfathered
    // existing membership stays visible as the current (unchanged) destination.
    if (!allowed && !current) {
      continue;
    }
    candidates.push({ id: project.id, name: project.name, current, allowed });
  }
  return { projects: candidates, ungroupedAllowed: true };
}

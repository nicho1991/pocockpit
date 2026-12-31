import type { ProjectTldrRecord } from './project-tldr';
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
  readonly tldr?: ProjectTldrRecord;
  readonly tldrUpdating?: boolean;
}

export const PROJECT_DIRECTORY_INVALID_ERROR = 'Choose an existing directory.';
export const PROJECT_CREATE_FAILED_ERROR = 'Couldn’t create Project.';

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

export function parseOptionalProjectField(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseInitialRepoPaths(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const paths: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      return undefined;
    }
    if (entry === '') {
      paths.push('');
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    paths.push(trimmed);
  }
  return paths;
}

export function normalizeProjectName(value: string): string | null {
  const check = checkProjectName(value);
  return check.status === 'valid' ? check.name : null;
}

export function normalizeProjectDirectory(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const collapsed = value.trim().replace(/\/+/gu, '/');
  if (collapsed.length === 0) {
    return null;
  }
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

export interface ProjectTargetLike {
  readonly archived?: boolean;
  readonly directory?: string | null;
  readonly branch?: string | null;
}

export function hasProjectTarget(project: ProjectTargetLike): boolean {
  if (project.archived === true) {
    return false;
  }
  if (normalizeProjectDirectory(project.directory) === null) {
    return false;
  }
  return typeof project.branch === 'string' && project.branch.trim().length > 0;
}

export function projectAcceptsWorkingDirectory(
  project: ProjectTargetLike,
  workingDirectory: string | null | undefined,
): boolean {
  if (!hasProjectTarget(project)) {
    return false;
  }
  const directory = normalizeProjectDirectory(project.directory);
  const sessionDirectory = normalizeProjectDirectory(workingDirectory);
  return directory !== null && sessionDirectory !== null && directory === sessionDirectory;
}

export const PROJECT_TARGET_UNAVAILABLE_ERROR =
  'Set the Project Directory and Project Branch before using this Project for Sessions.';

export interface MoveCandidateProject extends ProjectTargetLike {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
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
  return projectAcceptsWorkingDirectory(project, workingDirectory);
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
    if (!allowed && !current) {
      continue;
    }
    candidates.push({ id: project.id, name: project.name, current, allowed });
  }
  return { projects: candidates, ungroupedAllowed: true };
}

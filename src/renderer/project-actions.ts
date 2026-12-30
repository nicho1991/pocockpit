import { UNGROUPED_PROJECT_NAME } from '../shared/project';
import type { SessionSummary } from '../shared/session';

export function countProjectSessions(
  sessions: readonly SessionSummary[],
  projectId: string,
): number {
  return sessions.filter((session) => session.projectId === projectId).length;
}

export function projectDestinationName(
  projects: readonly { readonly id: string; readonly name: string }[],
  projectId: string | null,
): string {
  if (projectId === null) {
    return UNGROUPED_PROJECT_NAME;
  }
  return projects.find((project) => project.id === projectId)?.name ?? UNGROUPED_PROJECT_NAME;
}

export function restoredProjectSelection(
  previousSelectedProjectId: string | null,
  projects: readonly { readonly id: string }[],
): string | null {
  if (previousSelectedProjectId === null) {
    return null;
  }
  return projects.some((project) => project.id === previousSelectedProjectId)
    ? previousSelectedProjectId
    : null;
}

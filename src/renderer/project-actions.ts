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
    return 'Ungrouped';
  }
  return projects.find((project) => project.id === projectId)?.name ?? 'Ungrouped';
}

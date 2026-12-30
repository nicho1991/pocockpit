import type { ProjectSummary } from './project';
import { compareSessionRecency } from './session';
import type { SessionSummary } from './session';

export const PROJECT_PROMPT_SECTION_NAME = 'projects';
export const PROJECT_STATE_UNAVAILABLE_TEXT = 'Current Project state is unavailable.';

export const PROJECT_STATE_MAX_SESSIONS = 200;
export const PROJECT_STATE_MAX_BYTES = 50 * 1024;
export const PROJECT_STATE_MAX_LINES = 2000;

export interface ProjectStateProject {
  readonly id: string;
  readonly name: string;
}

export interface ProjectStateSession {
  readonly id: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly archived: boolean;
  readonly running: boolean;
  readonly focused: boolean;
  readonly modifiedAt: string;
}

export interface ProjectStatePayload {
  readonly projects: readonly ProjectStateProject[];
  readonly sessions: readonly ProjectStateSession[];
  readonly truncated?: true;
  readonly projectsTotal?: number;
  readonly sessionsTotal?: number;
}

export interface ProjectStateCatalog {
  readonly projects: readonly ProjectSummary[];
  readonly sessions: readonly SessionSummary[];
  readonly focusedSessionId: string | null;
}

export interface ProjectStateFilter {
  readonly projectId?: string;
}

export function projectPromptContext(project: ProjectSummary | null): string {
  const inProject =
    project !== null && project.id.trim().length > 0 && project.name.trim().length > 0;
  if (!inProject) {
    return [
      'Pocockpit Projects: This Session is not in a Project (Ungrouped).',
      'A Project is a user-defined grouping of Sessions, independent of the Working Directory.',
      'Call project_state to read the current Projects and Sessions.',
    ].join('\n');
  }
  return [
    `Pocockpit Projects: This Session belongs to Project "${project.name}" (id: ${project.id}).`,
    'A Project is a user-defined grouping of Sessions, independent of the Working Directory.',
    `Call project_state with projectId "${project.id}" to read this Project and its Sessions, or without arguments for all Projects.`,
    'Work on one feature branch per repo for the whole Project and open one PR per repo; do not commit to master or open per-ticket PRs to master unless the user explicitly asks.',
  ].join('\n');
}

interface OrderedSession {
  readonly session: SessionSummary;
  readonly projectId: string | null;
  readonly projectRank: number;
}

function orderSessions(
  projects: readonly ProjectSummary[],
  sessions: readonly SessionSummary[],
): OrderedSession[] {
  const projectRanks = new Map(projects.map((project, index) => [project.id, index]));
  const ungroupedRank = projects.length;
  const ordered: OrderedSession[] = sessions.map((session) => {
    const projectId =
      session.projectId !== null && projectRanks.has(session.projectId) ? session.projectId : null;
    return {
      session,
      projectId,
      projectRank:
        projectId === null ? ungroupedRank : (projectRanks.get(projectId) ?? ungroupedRank),
    };
  });
  ordered.sort((a, b) => {
    if (a.projectRank !== b.projectRank) {
      return a.projectRank - b.projectRank;
    }
    return compareSessionRecency(a.session, b.session);
  });
  return ordered;
}

function serializePayload(
  projects: readonly ProjectStateProject[],
  sessions: readonly ProjectStateSession[],
  totals: {
    readonly truncated: boolean;
    readonly projectsTotal: number;
    readonly sessionsTotal: number;
  },
): string {
  const payload: ProjectStatePayload = totals.truncated
    ? {
        projects,
        sessions,
        truncated: true,
        projectsTotal: totals.projectsTotal,
        sessionsTotal: totals.sessionsTotal,
      }
    : { projects, sessions };
  return JSON.stringify(payload);
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) {
      continue;
    }
    if (codePoint <= 0x7f) {
      bytes += 1;
    } else if (codePoint <= 0x7ff) {
      bytes += 2;
    } else if (codePoint <= 0xffff) {
      bytes += 3;
    } else {
      bytes += 4;
    }
  }
  return bytes;
}

function countLines(text: string): number {
  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      lines += 1;
    }
  }
  return lines;
}

function exceedsOutputBounds(text: string): boolean {
  return (
    utf8ByteLength(text) > PROJECT_STATE_MAX_BYTES || countLines(text) > PROJECT_STATE_MAX_LINES
  );
}

export function buildProjectStatePayload(
  catalog: ProjectStateCatalog,
  filter?: ProjectStateFilter,
): string {
  const trimmedProjectId = filter?.projectId?.trim();
  const projectIdFilter =
    trimmedProjectId !== undefined && trimmedProjectId.length > 0 ? trimmedProjectId : undefined;
  const projects: ProjectStateProject[] = catalog.projects
    .filter((project) => projectIdFilter === undefined || project.id === projectIdFilter)
    .map((project) => ({
      id: project.id,
      name: project.name,
    }));
  const allOrdered = orderSessions(catalog.projects, catalog.sessions);
  const ordered =
    projectIdFilter === undefined
      ? allOrdered
      : allOrdered.filter((entry) => entry.projectId === projectIdFilter);
  const projectsTotal = projects.length;
  const sessionsTotal = ordered.length;
  let sessions: ProjectStateSession[] = ordered
    .slice(0, PROJECT_STATE_MAX_SESSIONS)
    .map(({ session, projectId }) => ({
      id: session.id,
      title: session.title,
      projectId,
      archived: session.archived,
      running: session.running === true,
      focused: catalog.focusedSessionId === session.id,
      modifiedAt: session.modifiedAt,
    }));
  let truncated = sessionsTotal > sessions.length;
  let text = serializePayload(projects, sessions, { truncated, projectsTotal, sessionsTotal });
  while (exceedsOutputBounds(text) && sessions.length > 0) {
    sessions = sessions.slice(0, -1);
    truncated = true;
    text = serializePayload(projects, sessions, { truncated, projectsTotal, sessionsTotal });
  }
  return text;
}

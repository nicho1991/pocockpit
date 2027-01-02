import type { ProjectRecord, ProjectSummary } from './project';
import { normalizeProjectTldrParagraph, projectHasTldr } from './project-tldr';
import { compareSessionRecency } from './session';
import type { SessionSummary } from './session';

export const PROJECT_PROMPT_SECTION_NAME = 'projects';
export const PROJECT_STATE_UNAVAILABLE_TEXT = 'Current Project state is unavailable.';
export const PROJECT_NOTES_UNAVAILABLE_TEXT = 'Current Project notes are unavailable.';
export const PROJECT_NOTES_UNGROUPED_TEXT =
  'This Session is not in a Project (Ungrouped); there are no Project notes.';
export const PROJECT_TLDR_UNAVAILABLE_TEXT = 'Current Project TLDR is unavailable.';
export const PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT = 'Project TLDR could not be saved.';
export const PROJECT_TLDR_UNGROUPED_TEXT =
  'This Session is not in a Project (Ungrouped); there is no Project TLDR.';
export const CURRENT_PROJECT_UNGROUPED_TEXT =
  'This Session is not in a Project (Ungrouped); there is no current Project. Call all_projects to read all Projects and Sessions.';

export const PROJECT_STATE_MAX_SESSIONS = 200;
export const PROJECT_STATE_MAX_BYTES = 50 * 1024;
export const PROJECT_STATE_MAX_LINES = 2000;

export interface ProjectStateProject {
  readonly id: string;
  readonly name: string;
  readonly directory: string | null;
  readonly branch: string | null;
  readonly hasTldr: boolean;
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

export interface ProjectNotesProject {
  readonly id: string;
  readonly name: string;
}

export type ProjectNotesPayload =
  | {
      readonly status: 'project';
      readonly project: ProjectNotesProject;
      readonly notes: string;
    }
  | { readonly status: 'ungrouped' };

export interface ProjectCatalog {
  readonly projects: readonly ProjectRecord[];
  readonly sessions: readonly SessionSummary[];
}

export interface ProjectTldrProject {
  readonly id: string;
  readonly name: string;
}

export type ProjectTldrPayload =
  | {
      readonly status: 'project';
      readonly project: ProjectTldrProject;
      readonly paragraph: string | null;
    }
  | { readonly status: 'ungrouped' };

export function buildProjectNotesPayload(catalog: ProjectCatalog, sessionId: string): string {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const projectId = session?.projectId ?? null;
  const project =
    projectId === null ? undefined : catalog.projects.find((entry) => entry.id === projectId);
  const payload: ProjectNotesPayload =
    project === undefined
      ? { status: 'ungrouped' }
      : {
          status: 'project',
          project: { id: project.id, name: project.name },
          notes: project.notes,
        };
  return JSON.stringify(payload);
}

export function parseProjectNotesPayload(text: string): ProjectNotesPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const status = record['status'];
  if (status === 'ungrouped') {
    return { status: 'ungrouped' };
  }
  if (status !== 'project') {
    return null;
  }
  const project = record['project'];
  const notes = record['notes'];
  if (typeof notes !== 'string' || typeof project !== 'object' || project === null) {
    return null;
  }
  if (Array.isArray(project)) {
    return null;
  }
  const projectRecord = project as Record<string, unknown>;
  const id = projectRecord['id'];
  const name = projectRecord['name'];
  if (typeof id !== 'string' || id.trim().length === 0) {
    return null;
  }
  if (typeof name !== 'string' || name.trim().length === 0) {
    return null;
  }
  return { status: 'project', project: { id, name }, notes };
}

export function projectNotesText(payload: ProjectNotesPayload): string {
  if (payload.status === 'ungrouped') {
    return PROJECT_NOTES_UNGROUPED_TEXT;
  }
  if (payload.notes.trim().length === 0) {
    return `Project "${payload.project.name}" has no notes.`;
  }
  return `Project: ${payload.project.name}\nNotes:\n${payload.notes}`;
}

export function buildProjectTldrPayload(catalog: ProjectCatalog, sessionId: string): string {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const projectId = session?.projectId ?? null;
  const project =
    projectId === null ? undefined : catalog.projects.find((entry) => entry.id === projectId);
  let payload: ProjectTldrPayload;
  if (project === undefined) {
    payload = { status: 'ungrouped' };
  } else {
    payload = {
      status: 'project',
      project: { id: project.id, name: project.name },
      paragraph: normalizeProjectTldrParagraph(project.tldr?.paragraph),
    };
  }
  return JSON.stringify(payload);
}

export function parseProjectTldrPayload(text: string): ProjectTldrPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const status = record['status'];
  if (status === 'ungrouped') {
    return { status: 'ungrouped' };
  }
  if (status !== 'project') {
    return null;
  }
  const project = record['project'];
  const paragraph = record['paragraph'];
  if (typeof project !== 'object' || project === null || Array.isArray(project)) {
    return null;
  }
  if (!(paragraph === null || typeof paragraph === 'string')) {
    return null;
  }
  const projectRecord = project as Record<string, unknown>;
  const id = projectRecord['id'];
  const name = projectRecord['name'];
  if (typeof id !== 'string' || id.trim().length === 0) {
    return null;
  }
  if (typeof name !== 'string' || name.trim().length === 0) {
    return null;
  }
  return {
    status: 'project',
    project: { id, name },
    paragraph: normalizeProjectTldrParagraph(paragraph),
  };
}

export function projectTldrText(payload: ProjectTldrPayload): string {
  if (payload.status === 'ungrouped') {
    return PROJECT_TLDR_UNGROUPED_TEXT;
  }
  if (payload.paragraph === null) {
    return `Project "${payload.project.name}" has no TL;DR yet.`;
  }
  return `Project: ${payload.project.name}\nTL;DR:\n${payload.paragraph}`;
}

export type ProjectTldrSaveStatus = 'saved' | 'ungrouped' | 'failed';

export function buildProjectTldrSavePayload(status: ProjectTldrSaveStatus): string {
  return JSON.stringify({ status });
}

export function parseProjectTldrSavePayload(text: string): ProjectTldrSaveStatus | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const status = (parsed as Record<string, unknown>)['status'];
  return status === 'saved' || status === 'ungrouped' || status === 'failed' ? status : null;
}

export const PROJECT_BRANCH_WORKFLOW_RULE =
  "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.";

export function projectPromptContext(project: ProjectSummary | null): string {
  const inProject =
    project !== null && project.id.trim().length > 0 && project.name.trim().length > 0;
  if (!inProject) {
    return [
      'Pocockpit Projects: This Session is not in a Project (Ungrouped).',
      'No Project applies to this Session: it is not a member of any Project, and none of the Project Directory, Project Branch, or Project workflow rules apply.',
      'Call all_projects to read the current Projects and Sessions.',
    ].join('\n');
  }
  const lines = [
    `Pocockpit Projects: This Session belongs to Project "${project.name}" (id: ${project.id}).`,
  ];
  if (typeof project.directory === 'string' && project.directory.length > 0) {
    lines.push(`Project Directory: ${project.directory}`);
  }
  if (typeof project.branch === 'string' && project.branch.length > 0) {
    lines.push(`Project Branch: ${project.branch}`);
  }
  if (!projectHasTldr(project)) {
    lines.push(
      'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
    );
  }
  lines.push(
    'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
    PROJECT_BRANCH_WORKFLOW_RULE,
  );
  return lines.join('\n');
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
      directory: project.directory ?? null,
      branch: project.branch ?? null,
      hasTldr: projectHasTldr(project),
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

import { queuedMessageCount } from './queue';
import type { SessionSummary } from './session';

export interface SidebarViewState {
  readonly selectedProject: string | null;
  readonly focusedSessionId: string | null;
  readonly collapsed: boolean;
  readonly archivedExpanded?: boolean;
}

export interface SidebarProject {
  readonly path: string;
  readonly name: string;
  readonly initial: string;
  readonly selected: boolean;
  readonly sessionCount: number;
  readonly running?: boolean;
}

export interface SidebarSessionRow {
  readonly id: string;
  readonly title: string;
  readonly focused: boolean;
  readonly modifiedAt: string;
  readonly running?: boolean;
  readonly generating?: boolean;
  readonly unread?: boolean;
  readonly queuedCount?: number;
  readonly error?: string;
}

export interface SidebarSessionList {
  readonly project: { readonly path: string; readonly name: string } | null;
  readonly rows: readonly SidebarSessionRow[];
  readonly emptyMessage: string;
}

export interface SidebarArchivedRow {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly projectName: string;
  readonly modifiedAt: string;
}

export interface SidebarArchivedSection {
  readonly count: number;
  readonly expanded: boolean;
  readonly rows: readonly SidebarArchivedRow[];
  readonly toggleLabel: string;
}

export interface SidebarProjection {
  readonly collapsed: boolean;
  readonly projects: readonly SidebarProject[];
  readonly sessionList: SidebarSessionList | null;
  readonly archived: SidebarArchivedSection;
  readonly toggleLabel: string;
}

interface VisibleSession extends SessionSummary {
  readonly normalizedProject: string;
}

interface ProjectGroup {
  readonly path: string;
  readonly sessions: readonly SessionSummary[];
  readonly latestModified: string;
  readonly name: string;
}

function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+/gu, '/');
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

function projectName(path: string): string {
  if (path === '/') {
    return 'root';
  }
  const parts = path.split('/').filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? 'root';
}

function uniqueInitial(name: string, taken: Set<string>): string {
  const letters = name.replace(/[^a-zA-Z0-9]/gu, '').toUpperCase() || 'P';
  for (const length of [1, 2, 3]) {
    if (letters.length < length) {
      break;
    }
    const candidate = letters.slice(0, length);
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
  const first = letters.slice(0, 1);
  let suffix = 2;
  while (taken.has(`${first}${String(suffix)}`)) {
    suffix += 1;
  }
  const candidate = `${first}${String(suffix)}`;
  taken.add(candidate);
  return candidate;
}

function compareRecency(
  a: { readonly modifiedAt: string },
  b: { readonly modifiedAt: string },
): number {
  return b.modifiedAt.localeCompare(a.modifiedAt);
}

function visibleSessions(sessions: readonly SessionSummary[]): VisibleSession[] {
  return sessions
    .filter((session) => !session.archived)
    .map((session) => {
      const normalizedProject = normalizeProjectPath(session.project);
      return { ...session, normalizedProject };
    })
    .filter((session) => session.normalizedProject.length > 0);
}

function archivedRows(
  sessions: readonly SessionSummary[],
  expanded: boolean,
): readonly SidebarArchivedRow[] {
  if (!expanded) {
    return [];
  }
  return sessions
    .filter((session) => session.archived && normalizeProjectPath(session.project).length > 0)
    .map((session) => {
      const normalizedProject = normalizeProjectPath(session.project);
      return {
        id: session.id,
        title: session.title,
        project: normalizedProject,
        projectName: projectName(normalizedProject),
        modifiedAt: session.modifiedAt,
      };
    })
    .sort(compareRecency);
}

function groupByProject(sessions: readonly VisibleSession[]): readonly ProjectGroup[] {
  const byPath = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const existing = byPath.get(session.normalizedProject) ?? [];
    existing.push(session);
    byPath.set(session.normalizedProject, existing);
  }
  const groups: ProjectGroup[] = [];
  for (const [path, projectSessions] of byPath) {
    const ordered = [...projectSessions].sort(compareRecency);
    const latest = ordered[0];
    groups.push({
      path,
      sessions: ordered,
      latestModified: latest?.modifiedAt ?? '',
      name: projectName(path),
    });
  }
  return groups.sort(
    (a, b) =>
      compareRecency({ modifiedAt: a.latestModified }, { modifiedAt: b.latestModified }) ||
      a.name.localeCompare(b.name),
  );
}

function findVisibleProject(
  groups: readonly ProjectGroup[],
  path: string | null,
): ProjectGroup | null {
  if (path === null) {
    return null;
  }
  return groups.find((group) => group.path === path) ?? null;
}

export function projectSidebar(
  sessions: readonly SessionSummary[],
  view: SidebarViewState,
): SidebarProjection {
  const visible = visibleSessions(sessions);
  const groups = groupByProject(visible);

  const focusedProject =
    view.focusedSessionId !== null
      ? (visible.find((session) => session.id === view.focusedSessionId)?.normalizedProject ?? null)
      : null;
  const selectedGroup =
    findVisibleProject(groups, view.selectedProject) ??
    findVisibleProject(groups, focusedProject) ??
    groups[0] ??
    null;

  const takenInitials = new Set<string>();
  const projects: SidebarProject[] = groups.map((group) => ({
    path: group.path,
    name: group.name,
    initial: uniqueInitial(group.name, takenInitials),
    selected: group === selectedGroup,
    sessionCount: group.sessions.length,
    ...(group.sessions.some((session) => session.running === true) ? { running: true } : {}),
  }));

  const sessionList: SidebarSessionList | null = view.collapsed
    ? null
    : {
        project: selectedGroup ? { path: selectedGroup.path, name: selectedGroup.name } : null,
        rows:
          selectedGroup?.sessions.map((session) => {
            const focused = session.id === view.focusedSessionId;
            return {
              id: session.id,
              title: session.title,
              focused,
              modifiedAt: session.modifiedAt,
              ...(session.running === true ? { running: true } : {}),
              ...(session.generating === true ? { generating: true } : {}),
              ...(session.unread === true && !focused ? { unread: true } : {}),
              ...(queuedMessageCount(session.queue) > 0
                ? { queuedCount: queuedMessageCount(session.queue) }
                : {}),
              ...(session.error !== undefined ? { error: session.error } : {}),
            };
          }) ?? [],
        emptyMessage: 'No sessions yet.',
      };

  const archivedExpanded = view.archivedExpanded === true;
  const archivedCount = sessions.filter(
    (session) => session.archived && normalizeProjectPath(session.project).length > 0,
  ).length;

  return {
    collapsed: view.collapsed,
    projects,
    sessionList,
    archived: {
      count: archivedCount,
      expanded: archivedExpanded,
      rows: archivedRows(sessions, archivedExpanded),
      toggleLabel: archivedExpanded ? 'Hide archived Sessions' : 'Show archived Sessions',
    },
    toggleLabel: view.collapsed ? 'Expand sidebar' : 'Collapse sidebar',
  };
}

export function toggleSidebar(view: SidebarViewState): SidebarViewState {
  return { ...view, collapsed: !view.collapsed };
}

export function selectProjectInSidebar(
  view: SidebarViewState,
  projectPath: string,
): SidebarViewState {
  return { ...view, selectedProject: projectPath, collapsed: false };
}

export function toggleArchivedSection(view: SidebarViewState): SidebarViewState {
  return { ...view, archivedExpanded: view.archivedExpanded !== true };
}

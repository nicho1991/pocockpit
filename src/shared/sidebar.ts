import { UNGROUPED_PROJECT_NAME } from './project';
import type { ProjectSummary } from './project';
import { queuedMessageCount } from './queue';
import type { SessionSummary } from './session';

export interface SidebarViewState {
  readonly selectedProjectId: string | null;
  readonly collapsed: boolean;
  readonly archivedExpanded?: boolean;
}

export interface SidebarProject {
  readonly id: string | null;
  readonly name: string;
  readonly initial: string;
  readonly ungrouped: boolean;
  readonly selected: boolean;
  readonly sessionCount: number;
  readonly archivedCount: number;
  readonly attention?: SidebarAttention;
}

export type SidebarAttention = 'generating' | 'unread';

export interface SidebarSessionRow {
  readonly id: string;
  readonly title: string;
  readonly workingDirectory: string;
  readonly focused: boolean;
  readonly modifiedAt: string;
  readonly attention?: SidebarAttention;
  readonly queuedCount?: number;
  readonly error?: string;
}

export interface SidebarArchivedRow {
  readonly id: string;
  readonly title: string;
  readonly workingDirectory: string;
  readonly modifiedAt: string;
}

export interface SidebarArchivedSection {
  readonly count: number;
  readonly expanded: boolean;
  readonly rows: readonly SidebarArchivedRow[];
  readonly toggleLabel: string;
}

export interface SidebarSessionList {
  readonly project: {
    readonly id: string | null;
    readonly name: string;
    readonly ungrouped: boolean;
  };
  readonly rows: readonly SidebarSessionRow[];
  readonly empty: boolean;
  readonly emptyMessage: string;
  readonly workingDirectoriesLabel: string | null;
  readonly archived: SidebarArchivedSection;
}

export interface SidebarProjection {
  readonly collapsed: boolean;
  readonly projects: readonly SidebarProject[];
  readonly sessionList: SidebarSessionList | null;
  readonly toggleLabel: string;
}

interface ProjectGroup {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly ungrouped: boolean;
  readonly active: readonly SessionSummary[];
  readonly archived: readonly SessionSummary[];
  readonly workingDirectoriesLabel: string | null;
}

export function attentionLabel(attention: SidebarAttention | undefined): string {
  if (attention === 'generating') {
    return 'Generating reply';
  }
  if (attention === 'unread') {
    return 'Unread reply';
  }
  return 'Idle';
}

export function sessionAttentionDotClass(
  attention: SidebarAttention | undefined,
): 'generating-dot' | 'attention-dot' | 'plain-dot' {
  if (attention === 'generating') {
    return 'generating-dot';
  }
  return attention === 'unread' ? 'attention-dot' : 'plain-dot';
}

export function projectAttentionDotClass(
  attention: SidebarAttention | undefined,
): 'rail-generating' | 'rail-attention' | null {
  if (attention === 'generating') {
    return 'rail-generating';
  }
  return attention === 'unread' ? 'rail-attention' : null;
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
  a: { readonly modifiedAt: string; readonly id: string },
  b: { readonly modifiedAt: string; readonly id: string },
): number {
  return b.modifiedAt.localeCompare(a.modifiedAt) || a.id.localeCompare(b.id);
}

function groupKey(projectId: string | null): string {
  return projectId === null ? 'ungrouped' : `project:${projectId}`;
}

function workingDirectoriesLabel(
  sessions: readonly SessionSummary[],
  isProject: boolean,
): string | null {
  if (!isProject) {
    return null;
  }
  const directories = new Set(sessions.map((session) => session.workingDirectory));
  return directories.size > 1 ? `Working Directories: ${String(directories.size)}` : null;
}

interface GroupBuckets {
  readonly active: SessionSummary[];
  readonly archived: SessionSummary[];
}

function buildGroups(
  projects: readonly ProjectSummary[],
  sessions: readonly SessionSummary[],
): readonly ProjectGroup[] {
  const knownProjectIds = new Set(projects.map((project) => project.id));
  const buckets = new Map<string, GroupBuckets>();
  for (const project of projects) {
    buckets.set(groupKey(project.id), { active: [], archived: [] });
  }
  buckets.set(groupKey(null), { active: [], archived: [] });
  for (const session of sessions) {
    const resolvedId =
      session.projectId !== null && knownProjectIds.has(session.projectId)
        ? session.projectId
        : null;
    const bucket = buckets.get(groupKey(resolvedId));
    if (bucket === undefined) {
      continue;
    }
    if (session.archived) {
      bucket.archived.push(session);
    } else {
      bucket.active.push(session);
    }
  }
  const groups: ProjectGroup[] = [];
  for (const project of projects) {
    const bucket = buckets.get(groupKey(project.id)) ?? { active: [], archived: [] };
    const active = [...bucket.active].sort(compareRecency);
    const archived = [...bucket.archived].sort(compareRecency);
    groups.push({
      key: groupKey(project.id),
      id: project.id,
      name: project.name,
      ungrouped: false,
      active,
      archived,
      workingDirectoriesLabel: workingDirectoriesLabel([...active, ...archived], true),
    });
  }
  const ungroupedBucket = buckets.get(groupKey(null)) ?? { active: [], archived: [] };
  const ungroupedActive = [...ungroupedBucket.active].sort(compareRecency);
  const ungroupedArchived = [...ungroupedBucket.archived].sort(compareRecency);
  groups.push({
    key: groupKey(null),
    id: null,
    name: UNGROUPED_PROJECT_NAME,
    ungrouped: true,
    active: ungroupedActive,
    archived: ungroupedArchived,
    workingDirectoriesLabel: null,
  });
  return groups;
}

function findSelectedGroup(
  groups: readonly ProjectGroup[],
  selectedProjectId: string | null,
  focusedSessionId: string | null,
): ProjectGroup {
  const requested = groups.find((group) => group.id === selectedProjectId);
  if (requested !== undefined) {
    return requested;
  }
  if (focusedSessionId !== null) {
    const focusedGroup = groups.find((group) =>
      group.active.some((session) => session.id === focusedSessionId),
    );
    if (focusedGroup !== undefined) {
      return focusedGroup;
    }
  }
  const ungrouped = groups.find((group) => group.ungrouped);
  if (ungrouped === undefined) {
    throw new Error('Sidebar projection always includes Ungrouped');
  }
  return ungrouped;
}

function sessionAttention(session: SessionSummary, focused: boolean): SidebarAttention | undefined {
  if (session.generating === true) {
    return 'generating';
  }
  if (session.unread === true && !focused) {
    return 'unread';
  }
  return undefined;
}

function projectAttention(
  sessions: readonly SessionSummary[],
  focusedSessionId: string | null,
): SidebarAttention | undefined {
  const attentions = sessions.map((session) =>
    sessionAttention(session, session.id === focusedSessionId),
  );
  if (attentions.includes('generating')) {
    return 'generating';
  }
  return attentions.includes('unread') ? 'unread' : undefined;
}

function activeRows(
  sessions: readonly SessionSummary[],
  focusedSessionId: string | null,
): readonly SidebarSessionRow[] {
  return sessions.map((session) => {
    const focused = session.id === focusedSessionId;
    const queuedCount = queuedMessageCount(session.queue);
    const attention = sessionAttention(session, focused);
    return {
      id: session.id,
      title: session.title,
      workingDirectory: session.workingDirectory,
      focused,
      modifiedAt: session.modifiedAt,
      ...(attention !== undefined ? { attention } : {}),
      ...(queuedCount > 0 ? { queuedCount } : {}),
      ...(session.error !== undefined ? { error: session.error } : {}),
    };
  });
}

function archivedRows(sessions: readonly SessionSummary[]): readonly SidebarArchivedRow[] {
  return sessions.map((session) => ({
    id: session.id,
    title: session.title,
    workingDirectory: session.workingDirectory,
    modifiedAt: session.modifiedAt,
  }));
}

export function projectSidebar(
  projects: readonly ProjectSummary[],
  sessions: readonly SessionSummary[],
  view: SidebarViewState,
  focusedSessionId: string | null = null,
): SidebarProjection {
  const groups = buildGroups(projects, sessions);
  const selectedGroup = findSelectedGroup(groups, view.selectedProjectId, focusedSessionId);
  const takenInitials = new Set<string>();
  const sidebarProjects: SidebarProject[] = groups.map((group) => {
    const attention = projectAttention(group.active, focusedSessionId);
    const initial = group.ungrouped ? '∅' : uniqueInitial(group.name, takenInitials);
    return {
      id: group.id,
      name: group.name,
      initial,
      ungrouped: group.ungrouped,
      selected: group.key === selectedGroup.key,
      sessionCount: group.active.length,
      archivedCount: group.archived.length,
      ...(attention !== undefined ? { attention } : {}),
    };
  });

  const archivedExpanded = view.archivedExpanded === true;
  const sessionList: SidebarSessionList | null = view.collapsed
    ? null
    : {
        project: {
          id: selectedGroup.id,
          name: selectedGroup.name,
          ungrouped: selectedGroup.ungrouped,
        },
        rows: activeRows(selectedGroup.active, focusedSessionId),
        empty: selectedGroup.active.length === 0,
        emptyMessage: 'No Sessions yet',
        workingDirectoriesLabel: selectedGroup.workingDirectoriesLabel,
        archived: {
          count: selectedGroup.archived.length,
          expanded: archivedExpanded,
          rows: archivedExpanded ? archivedRows(selectedGroup.archived) : [],
          toggleLabel: `Archived (${String(selectedGroup.archived.length)})`,
        },
      };

  return {
    collapsed: view.collapsed,
    projects: sidebarProjects,
    sessionList,
    toggleLabel: view.collapsed ? 'Expand sidebar' : 'Collapse sidebar',
  };
}

export function toggleSidebar(view: SidebarViewState): SidebarViewState {
  return { ...view, collapsed: !view.collapsed };
}

export function selectProjectInSidebar(
  view: SidebarViewState,
  projectId: string | null,
): SidebarViewState {
  return { ...view, selectedProjectId: projectId, collapsed: false };
}

export function toggleArchivedSection(view: SidebarViewState): SidebarViewState {
  return { ...view, archivedExpanded: view.archivedExpanded !== true };
}

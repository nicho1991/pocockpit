import { randomUUID } from 'node:crypto';

import { normalizeOptionalWorkingDirectory } from '../shared/draft';
import { normalizeProjectName, projectAcceptsWorkingDirectory } from '../shared/project';
import type { ProjectRecord, ProjectSummary } from '../shared/project';
import type { ProjectTldrRecord } from '../shared/project-tldr';
import { deriveSessionTitle, SESSION_TITLE_FALLBACK } from '../shared/session';
import type { SessionSummary } from '../shared/session';
import { CATALOG_VERSION } from './app-state';
import type { AppStateStore, CatalogState, RememberedSession } from './app-state';

export interface DiscoveredSession {
  readonly id: string;
  readonly path: string;
  readonly workingDirectory: string;
  readonly name?: string;
  readonly firstMessage?: string;
  readonly modifiedAt: string;
}

export type DiscoverPiSessions = () => Promise<readonly DiscoveredSession[]>;

export type SessionStoreErrorLogger = (message: string, error: unknown) => void;

export interface SessionCatalog {
  readonly projects: readonly ProjectRecord[];
  readonly sessions: readonly SessionSummary[];
  readonly focusedSessionId: string | null;
  readonly selectedProjectId: string | null;
  readonly lastWorkingDirectory: string | null;
}

export interface NewSessionRecord {
  readonly id: string;
  readonly path: string;
  readonly workingDirectory: string;
  readonly projectId?: string | null;
  readonly title: string;
  readonly modifiedAt: string;
}

export interface CreateProjectDetails {
  readonly name: string;
  readonly directory: string;
  readonly branch: string;
  readonly note: string;
  readonly initialRepoPaths: readonly string[];
}

export interface SessionStore {
  refresh(): Promise<SessionCatalog>;
  snapshot(): SessionCatalog;
  focusSession(sessionId: string): SessionCatalog;
  selectProject(projectId: string | null): SessionCatalog;
  createProjectWithDetails(details: CreateProjectDetails): SessionCatalog;
  setProjectDirectory(
    projectId: string,
    directory: string,
    branch: string,
    initialRepoPaths: readonly string[],
  ): SessionCatalog;
  renameProject(projectId: string, name: string): SessionCatalog;
  archiveProject(projectId: string): SessionCatalog;
  unarchiveProject(projectId: string): SessionCatalog;
  deleteProject(projectId: string): SessionCatalog;
  setProjectNotes(projectId: string, notes: string): SessionCatalog;
  setProjectTldr(projectId: string, tldr: ProjectTldrRecord): SessionCatalog;
  moveSession(sessionId: string, projectId: string | null): SessionCatalog;
  setArchived(sessionId: string, archived: boolean): SessionCatalog;
  setTitle(sessionId: string, title: string): SessionCatalog;
  addSession(session: NewSessionRecord): SessionCatalog;
  setLastWorkingDirectory(workingDirectory: string | null): SessionCatalog;
}

export interface SessionStoreOptions {
  readonly appState: AppStateStore;
  readonly discover: DiscoverPiSessions;
  readonly logError?: SessionStoreErrorLogger;
  readonly createProjectId?: () => string;
}

export interface CatalogMetadata {
  readonly focusedSessionId?: string | null;
  readonly selectedProjectId?: string | null;
  readonly lastWorkingDirectory?: string | null;
}

const emptyCatalog: SessionCatalog = {
  projects: [],
  sessions: [],
  focusedSessionId: null,
  selectedProjectId: null,
  lastWorkingDirectory: null,
};

function logStoreError(message: string, error: unknown): void {
  console.error(`Pocockpit session store: ${message}`, error);
}

function catalogStateOf(
  projects: readonly ProjectRecord[],
  remembered: readonly RememberedSession[],
  catalog: SessionCatalog,
): CatalogState {
  const state: {
    version: typeof CATALOG_VERSION;
    projects: readonly ProjectRecord[];
    sessions: readonly RememberedSession[];
    selectedProjectId?: string | null;
    lastWorkingDirectory?: string;
    focusedSessionId?: string;
  } = {
    version: CATALOG_VERSION,
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      archived: project.archived,
      notes: project.notes,
      directory: project.directory,
      branch: project.branch,
      initialRepoPaths: [...project.initialRepoPaths],
      ...(project.tldr === undefined ? {} : { tldr: project.tldr }),
    })),
    sessions: remembered,
    selectedProjectId: catalog.selectedProjectId,
  };
  if (catalog.focusedSessionId !== null) {
    state.focusedSessionId = catalog.focusedSessionId;
  }
  if (catalog.lastWorkingDirectory !== null) {
    state.lastWorkingDirectory = catalog.lastWorkingDirectory;
  }
  return state;
}

export function mergeDiscoveredSessions(
  discovered: readonly DiscoveredSession[],
  remembered: readonly RememberedSession[],
  projects: readonly ProjectRecord[] = [],
  metadata: CatalogMetadata = {},
): SessionCatalog {
  const projectIds = new Set(projects.map((project) => project.id));
  const archivedProjectIds = new Set(
    projects.filter((project) => project.archived).map((project) => project.id),
  );
  const rememberedById = new Map(remembered.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const sessions: SessionSummary[] = [];
  for (const entry of discovered) {
    if (seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    const workingDirectory = normalizeOptionalWorkingDirectory(entry.workingDirectory);
    if (workingDirectory === null) {
      continue;
    }
    const rememberedEntry = rememberedById.get(entry.id);
    const rememberedProjectId = rememberedEntry?.projectId;
    const projectId =
      rememberedProjectId !== undefined && projectIds.has(rememberedProjectId)
        ? rememberedProjectId
        : null;
    const titleSource: { name?: string; firstMessage?: string } = {};
    if (entry.name !== undefined) {
      titleSource.name = entry.name;
    }
    if (entry.firstMessage !== undefined) {
      titleSource.firstMessage = entry.firstMessage;
    }
    sessions.push({
      id: entry.id,
      path: entry.path,
      workingDirectory,
      projectId,
      title: deriveSessionTitle(titleSource),
      modifiedAt: entry.modifiedAt,
      archived: rememberedEntry?.archived ?? false,
    });
  }

  const focusedCandidate = metadata.focusedSessionId ?? null;
  const focusedSession =
    focusedCandidate === null
      ? undefined
      : sessions.find(
          (session) =>
            session.id === focusedCandidate &&
            !session.archived &&
            (session.projectId === null || !archivedProjectIds.has(session.projectId)),
        );
  const focusedSessionId = focusedSession?.id ?? null;

  const savedSelection = metadata.selectedProjectId;
  let selectedProjectId: string | null;
  if (
    typeof savedSelection === 'string' &&
    projectIds.has(savedSelection) &&
    !archivedProjectIds.has(savedSelection)
  ) {
    selectedProjectId = savedSelection;
  } else if (savedSelection === null) {
    selectedProjectId = null;
  } else {
    const focusedProjectId = focusedSession?.projectId ?? null;
    selectedProjectId =
      focusedProjectId !== null && !archivedProjectIds.has(focusedProjectId)
        ? focusedProjectId
        : null;
  }

  return {
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      archived: project.archived,
      notes: project.notes,
      directory: project.directory,
      branch: project.branch,
      initialRepoPaths: [...project.initialRepoPaths],
      ...(project.tldr === undefined ? {} : { tldr: project.tldr }),
    })),
    sessions,
    focusedSessionId,
    selectedProjectId,
    lastWorkingDirectory: normalizeOptionalWorkingDirectory(metadata.lastWorkingDirectory ?? null),
  };
}

function mergeRemembered(
  discoveredSessions: readonly SessionSummary[],
  remembered: readonly RememberedSession[],
  projectIds: ReadonlySet<string>,
): RememberedSession[] {
  const seen = new Set<string>();
  const merged: RememberedSession[] = [];
  for (const session of discoveredSessions) {
    const projectId =
      session.projectId !== null && projectIds.has(session.projectId)
        ? session.projectId
        : undefined;
    merged.push({
      id: session.id,
      path: session.path,
      archived: session.archived,
      ...(projectId !== undefined ? { projectId } : {}),
    });
    seen.add(session.id);
  }
  for (const entry of remembered) {
    if (seen.has(entry.id)) {
      continue;
    }
    const projectId =
      entry.projectId !== undefined && projectIds.has(entry.projectId)
        ? entry.projectId
        : undefined;
    merged.push({
      id: entry.id,
      path: entry.path,
      archived: entry.archived,
      ...(projectId !== undefined ? { projectId } : {}),
    });
  }
  return merged;
}

function nextUniqueProjectId(
  createProjectId: () => string,
  existing: readonly ProjectRecord[],
): string | null {
  const candidate = createProjectId().trim();
  if (candidate.length === 0 || existing.some((project) => project.id === candidate)) {
    return null;
  }
  return candidate;
}

function fallbackSelectionAfterArchive(
  projects: readonly ProjectSummary[],
  archivedProjectId: string,
): string | null {
  const index = projects.findIndex((project) => project.id === archivedProjectId);
  for (let cursor = index + 1; cursor < projects.length; cursor += 1) {
    const project = projects[cursor];
    if (project !== undefined && !project.archived) {
      return project.id;
    }
  }
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const project = projects[cursor];
    if (project !== undefined && !project.archived) {
      return project.id;
    }
  }
  return projects.find((project) => !project.archived)?.id ?? null;
}

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const logError = options.logError ?? logStoreError;
  const createProjectId = options.createProjectId ?? (() => `p_${randomUUID()}`);
  let catalog: SessionCatalog = emptyCatalog;
  let remembered: readonly RememberedSession[] = [];

  const persist = (next: SessionCatalog): void => {
    const projectIds = new Set(next.projects.map((project) => project.id));
    remembered = mergeRemembered(next.sessions, remembered, projectIds);
    options.appState.saveCatalog(catalogStateOf(next.projects, remembered, next));
  };

  const apply = (next: SessionCatalog, shouldPersist: boolean): SessionCatalog => {
    catalog = next;
    if (shouldPersist) {
      persist(next);
    }
    return catalog;
  };

  return {
    async refresh(): Promise<SessionCatalog> {
      const persisted = options.appState.getCatalog();
      let discovered: readonly DiscoveredSession[];
      try {
        discovered = await options.discover();
      } catch (error) {
        logError('failed to discover pi sessions', error);
        discovered = [];
      }
      const metadata: {
        focusedSessionId?: string | null;
        selectedProjectId?: string | null;
        lastWorkingDirectory?: string | null;
      } = {};
      if (persisted !== null) {
        if (persisted.focusedSessionId !== undefined) {
          metadata.focusedSessionId = persisted.focusedSessionId;
        }
        if (persisted.selectedProjectId !== undefined) {
          metadata.selectedProjectId = persisted.selectedProjectId;
        }
        if (persisted.lastWorkingDirectory !== undefined) {
          metadata.lastWorkingDirectory = persisted.lastWorkingDirectory;
        }
      }
      const next = mergeDiscoveredSessions(
        discovered,
        persisted?.sessions ?? [],
        persisted?.projects ?? [],
        metadata,
      );
      remembered = persisted?.sessions ?? [];
      return apply(next, true);
    },
    snapshot(): SessionCatalog {
      return catalog;
    },
    focusSession(sessionId: string): SessionCatalog {
      const session = catalog.sessions.find((entry) => entry.id === sessionId);
      if (session === undefined || session.archived) {
        return catalog;
      }
      if (session.projectId !== null) {
        const project = catalog.projects.find((entry) => entry.id === session.projectId);
        if (project?.archived === true) {
          return catalog;
        }
      }
      if (
        catalog.focusedSessionId === sessionId &&
        catalog.selectedProjectId === session.projectId
      ) {
        return catalog;
      }
      return apply(
        { ...catalog, focusedSessionId: sessionId, selectedProjectId: session.projectId },
        true,
      );
    },
    selectProject(projectId: string | null): SessionCatalog {
      if (
        projectId !== null &&
        !catalog.projects.some((project) => project.id === projectId && !project.archived)
      ) {
        return catalog;
      }
      if (catalog.selectedProjectId === projectId) {
        return catalog;
      }
      return apply({ ...catalog, selectedProjectId: projectId }, true);
    },
    createProjectWithDetails(details: CreateProjectDetails): SessionCatalog {
      const normalized = normalizeProjectName(details.name);
      const directory = normalizeOptionalWorkingDirectory(details.directory);
      const branch = details.branch.trim();
      if (normalized === null || directory === null || branch.length === 0) {
        return catalog;
      }
      const id = nextUniqueProjectId(createProjectId, catalog.projects);
      if (id === null) {
        return catalog;
      }
      const project: ProjectRecord = {
        id,
        name: normalized,
        notes: details.note,
        archived: false,
        directory,
        branch,
        initialRepoPaths: [...details.initialRepoPaths],
      };
      return apply(
        {
          ...catalog,
          projects: [...catalog.projects, project],
          selectedProjectId: project.id,
        },
        true,
      );
    },
    setProjectDirectory(
      projectId: string,
      directory: string,
      branch: string,
      initialRepoPaths: readonly string[],
    ): SessionCatalog {
      const target = catalog.projects.find((project) => project.id === projectId);
      const normalizedDirectory = normalizeOptionalWorkingDirectory(directory);
      const normalizedBranch = branch.trim();
      if (target === undefined) {
        return catalog;
      }
      if (
        target.directory !== null ||
        target.branch !== null ||
        normalizedDirectory === null ||
        normalizedBranch.length === 0
      ) {
        return catalog;
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId
          ? {
              ...project,
              directory: normalizedDirectory,
              branch: normalizedBranch,
              initialRepoPaths: [...initialRepoPaths],
            }
          : project,
      );
      return apply({ ...catalog, projects }, true);
    },
    renameProject(projectId: string, name: string): SessionCatalog {
      const normalized = normalizeProjectName(name);
      if (normalized === null) {
        return catalog;
      }
      const target = catalog.projects.find((project) => project.id === projectId);
      if (target === undefined || target.name === normalized) {
        return catalog;
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId ? { ...project, name: normalized } : project,
      );
      return apply({ ...catalog, projects }, true);
    },
    setProjectNotes(projectId: string, notes: string): SessionCatalog {
      const target = catalog.projects.find((project) => project.id === projectId);
      if (target === undefined || target.notes === notes) {
        return catalog;
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId ? { ...project, notes } : project,
      );
      return apply({ ...catalog, projects }, true);
    },
    setProjectTldr(projectId: string, tldr: ProjectTldrRecord): SessionCatalog {
      const target = catalog.projects.find((project) => project.id === projectId);
      if (target === undefined) {
        return catalog;
      }
      const currentTldr = target.tldr;
      if (currentTldr !== undefined) {
        if (
          currentTldr.paragraph === tldr.paragraph &&
          currentTldr.lastAttempt === tldr.lastAttempt
        ) {
          return catalog;
        }
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId ? { ...project, tldr } : project,
      );
      return apply({ ...catalog, projects }, true);
    },
    archiveProject(projectId: string): SessionCatalog {
      const target = catalog.projects.find((project) => project.id === projectId);
      if (target === undefined || target.archived) {
        return catalog;
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId ? { ...project, archived: true } : project,
      );
      const selectedProjectId =
        catalog.selectedProjectId === projectId
          ? fallbackSelectionAfterArchive(projects, projectId)
          : catalog.selectedProjectId;
      const focused = catalog.sessions.find((session) => session.id === catalog.focusedSessionId);
      const focusedSessionId = focused?.projectId === projectId ? null : catalog.focusedSessionId;
      return apply({ ...catalog, projects, selectedProjectId, focusedSessionId }, true);
    },
    unarchiveProject(projectId: string): SessionCatalog {
      const target = catalog.projects.find((project) => project.id === projectId);
      if (target?.archived !== true) {
        return catalog;
      }
      const projects = catalog.projects.map((project) =>
        project.id === projectId ? { ...project, archived: false } : project,
      );
      return apply(
        { ...catalog, projects, selectedProjectId: projectId, focusedSessionId: null },
        true,
      );
    },
    deleteProject(projectId: string): SessionCatalog {
      if (!catalog.projects.some((project) => project.id === projectId)) {
        return catalog;
      }
      const projects = catalog.projects.filter((project) => project.id !== projectId);
      const sessions = catalog.sessions.map((session) =>
        session.projectId === projectId ? { ...session, projectId: null } : session,
      );
      const selectedProjectId =
        catalog.selectedProjectId === projectId ? null : catalog.selectedProjectId;
      return apply({ ...catalog, projects, sessions, selectedProjectId }, true);
    },
    moveSession(sessionId: string, projectId: string | null): SessionCatalog {
      if (projectId !== null) {
        const project = catalog.projects.find((entry) => entry.id === projectId && !entry.archived);
        if (project === undefined) {
          return catalog;
        }
        const session = catalog.sessions.find((entry) => entry.id === sessionId);
        if (
          session === undefined ||
          (session.projectId !== projectId &&
            !projectAcceptsWorkingDirectory(project, session.workingDirectory))
        ) {
          return catalog;
        }
      }
      const target = catalog.sessions.find((session) => session.id === sessionId);
      if (target === undefined || target.projectId === projectId) {
        return catalog;
      }
      const sessions = catalog.sessions.map((session) =>
        session.id === sessionId ? { ...session, projectId } : session,
      );
      return apply({ ...catalog, sessions }, true);
    },
    addSession(record: NewSessionRecord): SessionCatalog {
      const workingDirectory = normalizeOptionalWorkingDirectory(record.workingDirectory);
      if (record.id.trim().length === 0 || workingDirectory === null) {
        return catalog;
      }
      const requestedProjectId = record.projectId ?? null;
      const requestedProject =
        requestedProjectId === null
          ? undefined
          : catalog.projects.find(
              (project) => project.id === requestedProjectId && !project.archived,
            );
      const projectId =
        requestedProject !== undefined &&
        projectAcceptsWorkingDirectory(requestedProject, workingDirectory)
          ? requestedProject.id
          : null;
      const title = record.title.trim().length > 0 ? record.title : SESSION_TITLE_FALLBACK;
      const session: SessionSummary = {
        id: record.id,
        path: record.path,
        workingDirectory,
        projectId,
        title,
        modifiedAt: record.modifiedAt,
        archived: false,
      };
      const exists = catalog.sessions.some((entry) => entry.id === record.id);
      const sessions = exists
        ? catalog.sessions.map((entry) => (entry.id === record.id ? session : entry))
        : [...catalog.sessions, session];
      return apply(
        { ...catalog, sessions, focusedSessionId: session.id, selectedProjectId: projectId },
        true,
      );
    },
    setArchived(sessionId: string, archived: boolean): SessionCatalog {
      const target = catalog.sessions.find((session) => session.id === sessionId);
      if (target === undefined || target.archived === archived) {
        return catalog;
      }
      const sessions = catalog.sessions.map((session) =>
        session.id === sessionId ? { ...session, archived } : session,
      );
      const focusedSessionId =
        archived && catalog.focusedSessionId === sessionId ? null : catalog.focusedSessionId;
      return apply({ ...catalog, sessions, focusedSessionId }, true);
    },
    setTitle(sessionId: string, title: string): SessionCatalog {
      const target = catalog.sessions.find((session) => session.id === sessionId);
      if (target === undefined || target.title === title) {
        return catalog;
      }
      const sessions = catalog.sessions.map((session) =>
        session.id === sessionId ? { ...session, title } : session,
      );
      return apply({ ...catalog, sessions }, false);
    },
    setLastWorkingDirectory(workingDirectory: string | null): SessionCatalog {
      const normalized = normalizeOptionalWorkingDirectory(workingDirectory);
      if (normalized === catalog.lastWorkingDirectory) {
        return catalog;
      }
      return apply({ ...catalog, lastWorkingDirectory: normalized }, true);
    },
  };
}

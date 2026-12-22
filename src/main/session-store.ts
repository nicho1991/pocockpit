import { normalizeProjectPath } from '../shared/project';
import { deriveSessionTitle } from '../shared/session';
import type { SessionSummary } from '../shared/session';
import type { AppStateStore, CatalogState, RememberedSession } from './app-state';

export interface DiscoveredSession {
  readonly id: string;
  readonly path: string;
  readonly project: string;
  readonly name?: string;
  readonly firstMessage?: string;
  readonly modifiedAt: string;
}

export type DiscoverPiSessions = () => Promise<readonly DiscoveredSession[]>;

export type SessionStoreErrorLogger = (message: string, error: unknown) => void;

export interface SessionCatalog {
  readonly sessions: readonly SessionSummary[];
  readonly focusedSessionId: string | null;
  readonly selectedProject: string | null;
}

export interface NewSessionRecord {
  readonly id: string;
  readonly path: string;
  readonly project: string;
  readonly title: string;
  readonly modifiedAt: string;
}

export interface SessionStore {
  refresh(): Promise<SessionCatalog>;
  snapshot(): SessionCatalog;
  focusSession(sessionId: string): SessionCatalog;
  selectProject(projectPath: string): SessionCatalog;
  setArchived(sessionId: string, archived: boolean): SessionCatalog;
  setTitle(sessionId: string, title: string): SessionCatalog;
  addSession(session: NewSessionRecord): SessionCatalog;
}

export interface SessionStoreOptions {
  readonly appState: AppStateStore;
  readonly discover: DiscoverPiSessions;
  readonly logError?: SessionStoreErrorLogger;
}

export interface CatalogMetadata {
  readonly focusedSessionId?: string | null;
  readonly selectedProject?: string | null;
}

const emptyCatalog: SessionCatalog = {
  sessions: [],
  focusedSessionId: null,
  selectedProject: null,
};

function logStoreError(message: string, error: unknown): void {
  console.error(`Pocockpit session store: ${message}`, error);
}

function catalogStateOf(
  remembered: readonly RememberedSession[],
  catalog: SessionCatalog,
): CatalogState {
  const state: {
    sessions: readonly RememberedSession[];
    focusedSessionId?: string;
    selectedProject?: string;
  } = { sessions: remembered };
  if (catalog.focusedSessionId !== null) {
    state.focusedSessionId = catalog.focusedSessionId;
  }
  if (catalog.selectedProject !== null) {
    state.selectedProject = catalog.selectedProject;
  }
  return state;
}

export function mergeDiscoveredSessions(
  discovered: readonly DiscoveredSession[],
  remembered: readonly RememberedSession[],
  metadata: CatalogMetadata = {},
): SessionCatalog {
  const rememberedById = new Map(remembered.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const sessions: SessionSummary[] = [];
  for (const entry of discovered) {
    if (seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    const project = normalizeProjectPath(entry.project);
    if (project.length === 0) {
      continue;
    }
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
      project,
      title: deriveSessionTitle(titleSource),
      modifiedAt: entry.modifiedAt,
      archived: rememberedById.get(entry.id)?.archived ?? false,
    });
  }

  const visible = sessions.filter((session) => !session.archived);
  const focusedSessionId =
    metadata.focusedSessionId !== undefined &&
    metadata.focusedSessionId !== null &&
    visible.some((session) => session.id === metadata.focusedSessionId)
      ? metadata.focusedSessionId
      : null;
  const selectedProject =
    metadata.selectedProject !== undefined &&
    metadata.selectedProject !== null &&
    visible.some(
      (session) => session.project === normalizeProjectPath(metadata.selectedProject ?? ''),
    )
      ? normalizeProjectPath(metadata.selectedProject)
      : null;

  return { sessions, focusedSessionId, selectedProject };
}

function mergeRemembered(
  discovered: readonly DiscoveredSession[],
  catalog: SessionCatalog,
  remembered: readonly RememberedSession[],
): RememberedSession[] {
  const discoveredById = new Map(discovered.map((entry) => [entry.id, entry]));
  const merged: RememberedSession[] = [];
  const seen = new Set<string>();
  for (const session of catalog.sessions) {
    const entry: RememberedSession = {
      id: session.id,
      path: session.path,
      project: session.project,
      archived: session.archived,
    };
    merged.push(entry);
    seen.add(entry.id);
  }
  for (const entry of remembered) {
    if (seen.has(entry.id) || discoveredById.has(entry.id)) {
      continue;
    }
    merged.push(entry);
  }
  return merged;
}

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const logError = options.logError ?? logStoreError;
  let catalog: SessionCatalog = emptyCatalog;
  let remembered: readonly RememberedSession[] = [];

  const persist = (next: SessionCatalog): void => {
    remembered = mergeRemembered(
      next.sessions.map((session) => ({
        id: session.id,
        path: session.path,
        project: session.project,
        modifiedAt: session.modifiedAt,
      })),
      next,
      remembered,
    );
    options.appState.saveCatalog(catalogStateOf(remembered, next));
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
      const metadata: CatalogMetadata = {
        focusedSessionId: persisted?.focusedSessionId ?? null,
        selectedProject: persisted?.selectedProject ?? null,
      };
      const next = mergeDiscoveredSessions(discovered, persisted?.sessions ?? [], metadata);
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
      if (catalog.focusedSessionId === sessionId && catalog.selectedProject === session.project) {
        return catalog;
      }
      return apply(
        { ...catalog, focusedSessionId: sessionId, selectedProject: session.project },
        true,
      );
    },
    selectProject(projectPath: string): SessionCatalog {
      const normalized = normalizeProjectPath(projectPath);
      const hasVisibleSession = catalog.sessions.some(
        (session) => !session.archived && session.project === normalized,
      );
      if (!hasVisibleSession || catalog.selectedProject === normalized) {
        return catalog;
      }
      return apply({ ...catalog, selectedProject: normalized }, true);
    },
    addSession(record: NewSessionRecord): SessionCatalog {
      const project = normalizeProjectPath(record.project);
      if (record.id.trim().length === 0 || project.length === 0) {
        return catalog;
      }
      const title = record.title.trim().length > 0 ? record.title : 'Untitled session';
      const session: SessionSummary = {
        id: record.id,
        path: record.path,
        project,
        title,
        modifiedAt: record.modifiedAt,
        archived: false,
      };
      const exists = catalog.sessions.some((entry) => entry.id === record.id);
      const sessions = exists
        ? catalog.sessions.map((entry) => (entry.id === record.id ? session : entry))
        : [...catalog.sessions, session];
      return apply({ sessions, focusedSessionId: session.id, selectedProject: project }, true);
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
      const projectStillVisible = sessions.some(
        (session) => !session.archived && session.project === target.project,
      );
      const selectedProject = archived
        ? catalog.selectedProject === target.project && !projectStillVisible
          ? null
          : catalog.selectedProject
        : target.project;
      return apply({ sessions, focusedSessionId, selectedProject }, true);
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
  };
}

import { describe, expect, it } from 'vitest';

import {
  projectSidebar,
  selectProjectInSidebar,
  toggleArchivedSection,
  toggleSidebar,
} from '../src/shared/sidebar';
import type { SidebarViewState } from '../src/shared/sidebar';
import type { SessionSummary } from '../src/shared/session';

function session(overrides: Partial<SessionSummary> & Pick<SessionSummary, 'id' | 'project'>) {
  const base: SessionSummary = {
    id: overrides.id,
    path: `/sessions/${overrides.id}.jsonl`,
    project: overrides.project,
    title: `Session ${overrides.id}`,
    modifiedAt: '2025-01-01T00:00:00.000Z',
    archived: false,
  };
  return { ...base, ...overrides };
}

const expanded: SidebarViewState = {
  selectedProject: null,
  focusedSessionId: null,
  collapsed: false,
};

describe('projectSidebar grouping', () => {
  const sessions: SessionSummary[] = [
    session({ id: 'a1', project: '/work/alpha', modifiedAt: '2025-01-03T00:00:00.000Z' }),
    session({ id: 'a2', project: '/work/alpha/', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    session({ id: 'b1', project: '/work/beta', modifiedAt: '2025-01-04T00:00:00.000Z' }),
  ];

  it('groups sessions under Projects ordered by latest activity', () => {
    const projection = projectSidebar(sessions, { ...expanded, selectedProject: '/work/alpha' });

    expect(projection.projects).toEqual([
      { path: '/work/beta', name: 'beta', initial: 'B', selected: false, sessionCount: 1 },
      { path: '/work/alpha', name: 'alpha', initial: 'A', selected: true, sessionCount: 2 },
    ]);
    expect(projection.sessionList?.project).toEqual({ path: '/work/alpha', name: 'alpha' });
    expect(projection.sessionList?.rows.map((row) => row.id)).toEqual(['a1', 'a2']);
  });

  it('hides Projects that only have archived Sessions', () => {
    const projection = projectSidebar(
      [
        session({ id: 'a1', project: '/work/alpha', archived: true }),
        session({ id: 'b1', project: '/work/beta' }),
      ],
      expanded,
    );

    expect(projection.projects.map((project) => project.path)).toEqual(['/work/beta']);
    expect(projection.sessionList?.project?.path).toBe('/work/beta');
  });

  it('hides all Projects when every Session is archived', () => {
    const projection = projectSidebar(
      [session({ id: 'a1', project: '/work/alpha', archived: true })],
      expanded,
    );

    expect(projection.projects).toEqual([]);
    expect(projection.sessionList).toEqual({
      project: null,
      rows: [],
      emptyMessage: 'No sessions yet.',
    });
  });

  it('keeps the selected Project when it is still visible', () => {
    const projection = projectSidebar(
      [session({ id: 'a1', project: '/work/alpha' }), session({ id: 'b1', project: '/work/beta' })],
      { ...expanded, selectedProject: '/work/beta' },
    );

    expect(projection.projects.find((project) => project.selected)?.path).toBe('/work/beta');
    expect(projection.sessionList?.rows.map((row) => row.id)).toEqual(['b1']);
  });

  it('falls back to the focused Session project when the remembered Project is gone', () => {
    const projection = projectSidebar(
      [session({ id: 'a1', project: '/work/alpha' }), session({ id: 'b1', project: '/work/beta' })],
      { ...expanded, selectedProject: '/work/gone', focusedSessionId: 'b1' },
    );

    expect(projection.sessionList?.project?.path).toBe('/work/beta');
    expect(projection.sessionList?.rows).toEqual([
      {
        id: 'b1',
        title: 'Session b1',
        focused: true,
        modifiedAt: '2025-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('falls back to the first visible Project when nothing is selected', () => {
    const projection = projectSidebar(
      [
        session({ id: 'a1', project: '/work/alpha', modifiedAt: '2025-01-01T00:00:00.000Z' }),
        session({ id: 'b1', project: '/work/beta', modifiedAt: '2025-01-02T00:00:00.000Z' }),
      ],
      expanded,
    );

    expect(projection.sessionList?.project?.path).toBe('/work/beta');
  });

  it('marks only the Focused Session and ignores archived focus', () => {
    const projection = projectSidebar(
      [
        session({ id: 'a1', project: '/work/alpha' }),
        session({ id: 'a2', project: '/work/alpha', archived: true }),
      ],
      { ...expanded, focusedSessionId: 'a2' },
    );

    expect(
      projection.sessionList?.rows.map((row) => ({ id: row.id, focused: row.focused })),
    ).toEqual([{ id: 'a1', focused: false }]);
  });

  it('gives colliding Project initials a unique label', () => {
    const projection = projectSidebar(
      [
        session({ id: 'a1', project: '/work/alpha', modifiedAt: '2025-01-02T00:00:00.000Z' }),
        session({ id: 'b1', project: '/work/apricot', modifiedAt: '2025-01-01T00:00:00.000Z' }),
      ],
      expanded,
    );

    expect(projection.projects.map((project) => project.initial)).toEqual(['A', 'AP']);
  });

  it('names the root Project safely', () => {
    const projection = projectSidebar([session({ id: 'a1', project: '/' })], expanded);

    expect(projection.projects[0]?.name).toBe('root');
    expect(projection.projects[0]?.initial).toBe('R');
  });
});

describe('projectSidebar collapse', () => {
  const sessions = [session({ id: 'a1', project: '/work/alpha' })];

  it('keeps the Project rail and hides the Session list while collapsed', () => {
    const projection = projectSidebar(sessions, { ...expanded, collapsed: true });

    expect(projection.collapsed).toBe(true);
    expect(projection.projects.map((project) => project.path)).toEqual(['/work/alpha']);
    expect(projection.sessionList).toBeNull();
    expect(projection.toggleLabel).toBe('Expand sidebar');
  });

  it('shows the Session list while expanded', () => {
    const projection = projectSidebar(sessions, expanded);

    expect(projection.sessionList).not.toBeNull();
    expect(projection.toggleLabel).toBe('Collapse sidebar');
  });

  it('toggles collapsed without losing selection or focus', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/alpha',
      focusedSessionId: 'a1',
      collapsed: false,
    };

    expect(toggleSidebar(state)).toEqual({ ...state, collapsed: true });
    expect(toggleSidebar({ ...state, collapsed: true })).toEqual(state);
  });

  it('re-expands the Sidebar with the clicked Project selected', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/alpha',
      focusedSessionId: null,
      collapsed: true,
    };

    expect(selectProjectInSidebar(state, '/work/beta')).toEqual({
      selectedProject: '/work/beta',
      focusedSessionId: null,
      collapsed: false,
    });
  });

  it('keeps an expanded Sidebar expanded when a Project is clicked', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/alpha',
      focusedSessionId: 'a1',
      collapsed: false,
    };

    expect(selectProjectInSidebar(state, '/work/beta')).toEqual({
      selectedProject: '/work/beta',
      focusedSessionId: 'a1',
      collapsed: false,
    });
  });
});

describe('projectSidebar Archived section', () => {
  const sessions: SessionSummary[] = [
    session({
      id: 'a1',
      project: '/work/alpha',
      archived: true,
      modifiedAt: '2025-01-02T00:00:00.000Z',
    }),
    session({
      id: 'a2',
      project: '/work/alpha',
      archived: true,
      title: 'Older alpha',
      modifiedAt: '2025-01-01T00:00:00.000Z',
    }),
    session({
      id: 'b1',
      project: '/work/beta',
      archived: true,
      modifiedAt: '2025-01-03T00:00:00.000Z',
    }),
    session({ id: 'live', project: '/work/beta' }),
  ];

  it('lists archived Sessions newest first with their Project and count', () => {
    const projection = projectSidebar(sessions, { ...expanded, archivedExpanded: true });

    expect(projection.archived.count).toBe(3);
    expect(projection.archived.expanded).toBe(true);
    expect(projection.archived.toggleLabel).toBe('Hide archived Sessions');
    expect(projection.archived.rows).toEqual([
      {
        id: 'b1',
        title: 'Session b1',
        project: '/work/beta',
        projectName: 'beta',
        modifiedAt: '2025-01-03T00:00:00.000Z',
      },
      {
        id: 'a1',
        title: 'Session a1',
        project: '/work/alpha',
        projectName: 'alpha',
        modifiedAt: '2025-01-02T00:00:00.000Z',
      },
      {
        id: 'a2',
        title: 'Older alpha',
        project: '/work/alpha',
        projectName: 'alpha',
        modifiedAt: '2025-01-01T00:00:00.000Z',
      },
    ]);
    expect(projection.projects.map((project) => project.path)).toEqual(['/work/beta']);
  });

  it('keeps the archived count while collapsed but hides the rows', () => {
    const projection = projectSidebar(sessions, expanded);

    expect(projection.archived.count).toBe(3);
    expect(projection.archived.expanded).toBe(false);
    expect(projection.archived.rows).toEqual([]);
    expect(projection.archived.toggleLabel).toBe('Show archived Sessions');
  });

  it('reports an empty Archived section when nothing is archived', () => {
    const projection = projectSidebar([session({ id: 'live', project: '/work/beta' })], {
      ...expanded,
      archivedExpanded: true,
    });

    expect(projection.archived).toEqual({
      count: 0,
      expanded: true,
      rows: [],
      toggleLabel: 'Hide archived Sessions',
    });
  });

  it('toggles the Archived section without touching focus or selection', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/beta',
      focusedSessionId: 'live',
      collapsed: false,
      archivedExpanded: false,
    };

    expect(toggleArchivedSection(state)).toEqual({ ...state, archivedExpanded: true });
    expect(toggleArchivedSection({ ...state, archivedExpanded: true })).toEqual(state);
  });
});

describe('projectSidebar Running and unread indicators', () => {
  it('marks Project rail icons and Session rows as running independently of focus', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', project: '/work/alpha', running: true, generating: true }),
      session({ id: 'b1', project: '/work/beta' }),
    ];
    const projection = projectSidebar(sessions, {
      ...expanded,
      selectedProject: '/work/alpha',
      focusedSessionId: 'b1',
    });

    const alpha = projection.projects.find((project) => project.path === '/work/alpha');
    const beta = projection.projects.find((project) => project.path === '/work/beta');
    expect(alpha?.running).toBe(true);
    expect(beta?.running).toBeUndefined();
    expect(projection.sessionList?.rows).toEqual([
      expect.objectContaining({ id: 'a1', focused: false, running: true, generating: true }),
    ]);
    expect(projection.sessionList?.rows[0]?.unread).toBeUndefined();
  });

  it('shows the unread dot only for non-focused Sessions', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', project: '/work/alpha', running: true, unread: true }),
      session({ id: 'a2', project: '/work/alpha', running: true, unread: true }),
    ];
    const projection = projectSidebar(sessions, {
      ...expanded,
      selectedProject: '/work/alpha',
      focusedSessionId: 'a2',
    });

    const rows = projection.sessionList?.rows ?? [];
    expect(rows.find((row) => row.id === 'a1')?.unread).toBe(true);
    expect(rows.find((row) => row.id === 'a2')?.unread).toBeUndefined();
    expect(rows.find((row) => row.id === 'a1')?.focused).toBe(false);
    expect(rows.find((row) => row.id === 'a2')?.running).toBe(true);
  });

  it('carries a Session error for recoverable failures', () => {
    const sessions = [session({ id: 'a1', project: '/work/alpha', error: 'Project missing' })];
    const projection = projectSidebar(sessions, { ...expanded, selectedProject: '/work/alpha' });
    expect(projection.sessionList?.rows[0]?.error).toBe('Project missing');
  });
});

describe('projectSidebar queued counts', () => {
  it('shows queued counts for focused and background Session rows', () => {
    const sessions: SessionSummary[] = [
      session({
        id: 'a1',
        project: '/work/alpha',
        running: true,
        queue: { steering: ['now'], followUp: ['one', 'two'] },
      }),
      session({
        id: 'a2',
        project: '/work/alpha',
        running: true,
        queue: { steering: [], followUp: [] },
      }),
    ];
    const projection = projectSidebar(sessions, {
      ...expanded,
      selectedProject: '/work/alpha',
      focusedSessionId: 'a2',
    });

    const rows = projection.sessionList?.rows ?? [];
    expect(rows.find((row) => row.id === 'a1')?.queuedCount).toBe(3);
    expect(rows.find((row) => row.id === 'a2')?.queuedCount).toBeUndefined();
  });

  it('omits queuedCount for dormant Sessions without a queue', () => {
    const projection = projectSidebar([session({ id: 'a1', project: '/work/alpha' })], expanded);

    expect(projection.sessionList?.rows[0]?.queuedCount).toBeUndefined();
  });
});

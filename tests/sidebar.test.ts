import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  attentionLabel,
  projectAttentionDotClass,
  projectName,
  projectSidebar,
  selectProjectInSidebar,
  sessionAttentionDotClass,
  toggleArchivedSection,
  toggleSidebar,
} from '../src/shared/sidebar';
import type { SidebarAttention } from '../src/shared/sidebar';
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
  collapsed: false,
};

describe('projectName', () => {
  it('uses the last Project path segment', () => {
    expect(projectName('/home/user/pocockpit')).toBe('pocockpit');
    expect(projectName('/home/user/pocockpit/')).toBe('pocockpit');
  });

  it('falls back to root for the filesystem root', () => {
    expect(projectName('/')).toBe('root');
  });
});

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
      { ...expanded, selectedProject: '/work/gone' },
      'b1',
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
      expanded,
      'a2',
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
      collapsed: false,
    };

    expect(toggleSidebar(state)).toEqual({ ...state, collapsed: true });
    expect(toggleSidebar({ ...state, collapsed: true })).toEqual(state);
  });

  it('re-expands the Sidebar with the clicked Project selected', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/alpha',
      collapsed: true,
    };

    expect(selectProjectInSidebar(state, '/work/beta')).toEqual({
      selectedProject: '/work/beta',
      collapsed: false,
    });
  });

  it('keeps an expanded Sidebar expanded when a Project is clicked', () => {
    const state: SidebarViewState = {
      selectedProject: '/work/alpha',
      collapsed: false,
    };

    expect(selectProjectInSidebar(state, '/work/beta')).toEqual({
      selectedProject: '/work/beta',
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
      collapsed: false,
      archivedExpanded: false,
    };

    expect(toggleArchivedSection(state)).toEqual({ ...state, archivedExpanded: true });
    expect(toggleArchivedSection({ ...state, archivedExpanded: true })).toEqual(state);
  });
});

describe('projectSidebar attention dot semantics', () => {
  const alphaView: SidebarViewState = { ...expanded, selectedProject: '/work/alpha' };

  it('keeps idle, running-idle and focused-and-seen Sessions gray', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'dormant', project: '/work/alpha' }),
      session({ id: 'running-idle', project: '/work/alpha', running: true }),
      session({ id: 'focused-seen', project: '/work/alpha', running: true, generating: false }),
    ];

    const projection = projectSidebar(sessions, alphaView, 'focused-seen');
    const rows = projection.sessionList?.rows ?? [];

    expect(rows.map((row) => row.attention)).toEqual([undefined, undefined, undefined]);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'plain-dot',
      'plain-dot',
      'plain-dot',
    ]);
    expect(rows.some((row) => 'running' in row)).toBe(false);
    expect(projection.projects[0]?.attention).toBeUndefined();
    expect(projection.projects[0]?.selected).toBe(true);
    expect(projectAttentionDotClass(projection.projects[0]?.attention)).toBeNull();
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).not.toContain(
      'generating-dot',
    );
    expect(rows.some((row) => 'running' in row)).toBe(false);
    expect(attentionLabel(undefined)).toBe('Idle');
  });

  it('marks generating Sessions with green working dots whether focused or in the background', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'bg', project: '/work/alpha', running: true, generating: true }),
      session({ id: 'fg', project: '/work/alpha', running: true, generating: true }),
    ];

    const projection = projectSidebar(sessions, alphaView, 'fg');
    const rows = projection.sessionList?.rows ?? [];

    expect(
      rows.map((row) => ({ id: row.id, focused: row.focused, attention: row.attention })),
    ).toEqual([
      { id: 'bg', focused: false, attention: 'generating' },
      { id: 'fg', focused: true, attention: 'generating' },
    ]);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'generating-dot',
      'generating-dot',
    ]);
    expect(attentionLabel(rows[0]?.attention)).toBe('Generating reply');
    expect(projection.projects[0]?.attention).toBe('generating');
    expect(projectAttentionDotClass(projection.projects[0]?.attention)).toBe('rail-generating');
  });

  it('returns a focused Session to gray when its reply finishes', () => {
    const projection = projectSidebar(
      [session({ id: 'a1', project: '/work/alpha', running: true, generating: false })],
      alphaView,
      'a1',
    );
    const row = projection.sessionList?.rows[0];

    expect(row?.focused).toBe(true);
    expect(row?.attention).toBeUndefined();
    expect(sessionAttentionDotClass(row?.attention)).toBe('plain-dot');
    expect(projection.projects[0]?.attention).toBeUndefined();
  });

  it('keeps blue unread attention for a non-focused completed reply and clears it when focused', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', project: '/work/alpha', running: true, unread: true }),
    ];

    const unfocused = projectSidebar(sessions, alphaView, 'other-session');
    const unreadRow = unfocused.sessionList?.rows[0];
    expect(unreadRow?.focused).toBe(false);
    expect(unreadRow?.attention).toBe('unread');
    expect(attentionLabel(unreadRow?.attention)).toBe('Unread reply');
    expect(sessionAttentionDotClass(unreadRow?.attention)).toBe('attention-dot');
    expect(unfocused.projects[0]?.attention).toBe('unread');
    expect(projectAttentionDotClass(unfocused.projects[0]?.attention)).toBe('rail-attention');

    const focused = projectSidebar(sessions, alphaView, 'a1');
    expect(focused.sessionList?.rows[0]?.attention).toBeUndefined();
    expect(sessionAttentionDotClass(focused.sessionList?.rows[0]?.attention)).toBe('plain-dot');
    expect(projectAttentionDotClass(focused.projects[0]?.attention)).toBeNull();
  });

  it('shows the Project rail dot only while a Session in that Project is generating or unread', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'alpha-gen', project: '/work/alpha', running: true, generating: true }),
      session({ id: 'beta-idle', project: '/work/beta', running: true }),
      session({ id: 'gamma-unread', project: '/work/gamma', unread: true }),
    ];

    const projection = projectSidebar(sessions, alphaView);
    const attentionFor = (projectPath: string): SidebarAttention | undefined =>
      projection.projects.find((project) => project.path === projectPath)?.attention;

    expect(attentionFor('/work/alpha')).toBe('generating');
    expect(attentionFor('/work/beta')).toBeUndefined();
    expect(attentionFor('/work/gamma')).toBe('unread');
    expect(projectAttentionDotClass(attentionFor('/work/alpha'))).toBe('rail-generating');
    expect(projectAttentionDotClass(attentionFor('/work/beta'))).toBeNull();
    expect(projectAttentionDotClass(attentionFor('/work/gamma'))).toBe('rail-attention');
  });

  it('uses green generating and blue unread dot classes without legacy running classes', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', project: '/work/alpha', running: true, generating: true }),
      session({ id: 'a2', project: '/work/alpha', running: true }),
      session({ id: 'b1', project: '/work/beta', running: true, unread: true }),
      session({ id: 'c1', project: '/work/gamma', running: true }),
    ];

    const projection = projectSidebar(sessions, alphaView);
    const dotClasses = (projection.sessionList?.rows ?? []).map((row) =>
      sessionAttentionDotClass(row.attention),
    );
    const railClasses = projection.projects
      .map((project) => projectAttentionDotClass(project.attention))
      .filter((className) => className !== null);

    expect(new Set(dotClasses)).toEqual(new Set(['generating-dot', 'plain-dot']));
    expect(new Set(railClasses)).toEqual(new Set(['rail-generating', 'rail-attention']));
    expect([...dotClasses, ...railClasses]).not.toContain('running-dot');
    expect([...dotClasses, ...railClasses]).not.toContain('rail-running');
    expect([...dotClasses, ...railClasses]).not.toContain('unread-dot');
  });

  it('prefers generating over unread on both the Session row and the Project rail', () => {
    const sessions: SessionSummary[] = [
      session({
        id: 'a1',
        project: '/work/alpha',
        running: true,
        generating: true,
        unread: true,
        modifiedAt: '2025-01-02T00:00:00.000Z',
      }),
      session({
        id: 'a2',
        project: '/work/alpha',
        running: true,
        unread: true,
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
    ];

    const projection = projectSidebar(sessions, alphaView, 'other-session');
    const rows = projection.sessionList?.rows ?? [];

    expect(rows.map((row) => ({ id: row.id, attention: row.attention }))).toEqual([
      { id: 'a1', attention: 'generating' },
      { id: 'a2', attention: 'unread' },
    ]);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'generating-dot',
      'attention-dot',
    ]);
    expect(projection.projects[0]?.attention).toBe('generating');
    expect(projectAttentionDotClass(projection.projects[0]?.attention)).toBe('rail-generating');
  });

  it('carries a Session error for recoverable failures', () => {
    const sessions = [session({ id: 'a1', project: '/work/alpha', error: 'Project missing' })];
    const projection = projectSidebar(sessions, { ...expanded, selectedProject: '/work/alpha' });
    expect(projection.sessionList?.rows[0]?.error).toBe('Project missing');
  });
});

describe('Sidebar dot styling', () => {
  const rendererSource = readFileSync(
    path.resolve(__dirname, '..', 'src/renderer/renderer.ts'),
    'utf8',
  );
  const styleSource = readFileSync(path.resolve(__dirname, '..', 'src/renderer/style.css'), 'utf8');

  it('styles green generating dots, static blue unread dots and gray idle dots', () => {
    expect(styleSource).not.toContain('.running-dot');
    expect(styleSource).not.toContain('.rail-running');
    expect(styleSource).not.toContain('.unread-dot');
    expect(styleSource).not.toContain('running-pulse');
    expect(styleSource).toMatch(/--green:\s*#98c379/u);
    expect(styleSource).toMatch(/\.generating-dot\s*\{[^}]*background:\s*var\(--green\)/u);
    expect(styleSource).toMatch(/\.rail-generating\s*\{[^}]*background:\s*var\(--green\)/u);
    expect(styleSource).toMatch(/\.attention-dot\s*\{[^}]*background:\s*var\(--accent\)/u);
    expect(styleSource).toMatch(/\.rail-attention\s*\{[^}]*background:\s*var\(--accent\)/u);
    expect(styleSource).toMatch(/\.plain-dot\s*\{[^}]*background:\s*var\(--border-strong\)/u);
  });

  it('animates only generating dots and keeps a static fallback for reduced motion', () => {
    const block = (selector: string): string => {
      const pattern = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`, 'u');
      return pattern.exec(styleSource)?.[1] ?? '';
    };

    expect(block('.generating-dot')).toContain('animation: generating-pulse');
    expect(block('.rail-generating')).toContain('animation: generating-pulse');
    expect(block('.attention-dot')).not.toContain('animation');
    expect(block('.rail-attention')).not.toContain('animation');
    expect(block('.plain-dot')).not.toContain('animation');
    expect(styleSource).toMatch(/@keyframes\s+generating-pulse\s*\{/u);
    expect(styleSource).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.generating-dot,\s*\.rail-generating\s*\{[^}]*animation:\s*none/u,
    );
  });

  it('does not emit running dot classes or running dot copy from the renderer', () => {
    expect(rendererSource).not.toContain('running-dot');
    expect(rendererSource).not.toContain('rail-running');
    expect(rendererSource).not.toContain('row.running');
    expect(rendererSource).not.toContain('project.running');
    expect(rendererSource).not.toContain('(running)');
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
    const projection = projectSidebar(
      sessions,
      {
        ...expanded,
        selectedProject: '/work/alpha',
      },
      'a2',
    );

    const rows = projection.sessionList?.rows ?? [];
    expect(rows.find((row) => row.id === 'a1')?.queuedCount).toBe(3);
    expect(rows.find((row) => row.id === 'a2')?.queuedCount).toBeUndefined();
  });

  it('omits queuedCount for dormant Sessions without a queue', () => {
    const projection = projectSidebar([session({ id: 'a1', project: '/work/alpha' })], expanded);

    expect(projection.sessionList?.rows[0]?.queuedCount).toBeUndefined();
  });
});

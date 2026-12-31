import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  archivedProjectEntries,
  attentionLabel,
  projectAttentionDotClass,
  projectSidebar,
  selectProjectInSidebar,
  sessionAttentionDotClass,
  toggleArchivedSection,
} from '../src/shared/sidebar';
import type { SidebarAttention } from '../src/shared/sidebar';
import type { SidebarViewState } from '../src/shared/sidebar';
import type { PendingQuestionnaire } from '../src/shared/questionnaire';
import type { ProjectSummary } from '../src/shared/project';
import type { SessionSummary } from '../src/shared/session';

function session(overrides: Partial<SessionSummary> & Pick<SessionSummary, 'id'>): SessionSummary {
  const base: SessionSummary = {
    id: overrides.id,
    path: `/sessions/${overrides.id}.jsonl`,
    workingDirectory: '/work/alpha',
    projectId: null,
    title: `Session ${overrides.id}`,
    modifiedAt: '2025-01-01T00:00:00.000Z',
    archived: false,
  };
  return { ...base, ...overrides };
}

const projects: readonly ProjectSummary[] = [
  { id: 'p_alpha', name: 'Alpha', archived: false },
  { id: 'p_beta', name: 'Beta', archived: false },
];

const expanded: SidebarViewState = {
  selectedProjectId: null,
};

describe('projectSidebar grouping', () => {
  const sessions: SessionSummary[] = [
    session({
      id: 'a1',
      projectId: 'p_alpha',
      workingDirectory: '/work/alpha',
      modifiedAt: '2025-01-03T00:00:00.000Z',
    }),
    session({
      id: 'a2',
      projectId: 'p_alpha',
      workingDirectory: '/work/two',
      modifiedAt: '2025-01-02T00:00:00.000Z',
    }),
    session({
      id: 'b1',
      projectId: 'p_beta',
      workingDirectory: '/work/beta',
      modifiedAt: '2025-01-04T00:00:00.000Z',
    }),
    session({
      id: 'u1',
      projectId: null,
      workingDirectory: '/work/ungrouped',
      modifiedAt: '2025-01-05T00:00:00.000Z',
    }),
  ];

  it('keeps Projects in creation order with Ungrouped pinned last and includes empty Projects', () => {
    const projection = projectSidebar(
      [...projects, { id: 'p_empty', name: 'Empty', archived: false }],
      sessions,
      {
        ...expanded,
        selectedProjectId: 'p_alpha',
      },
    );

    expect(
      projection.projects.map((project) => [
        project.id,
        project.name,
        project.ungrouped,
        project.selected,
        project.sessionCount,
        project.archivedCount,
      ]),
    ).toEqual([
      ['p_alpha', 'Alpha', false, true, 2, 0],
      ['p_beta', 'Beta', false, false, 1, 0],
      ['p_empty', 'Empty', false, false, 0, 0],
      [null, 'Ungrouped', true, false, 1, 0],
    ]);
    expect(projection.sessionList.project).toEqual({
      id: 'p_alpha',
      name: 'Alpha',
      ungrouped: false,
    });
    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['a1', 'a2']);
  });

  it('orders Sessions within a group by recency with a deterministic id tie-break', () => {
    const projection = projectSidebar(
      projects,
      [
        session({
          id: 'z',
          projectId: 'p_alpha',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        }),
        session({
          id: 'a',
          projectId: 'p_alpha',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        }),
      ],
      { ...expanded, selectedProjectId: 'p_alpha' },
    );

    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['a', 'z']);
  });

  it('hides archived Sessions from active lists and counts them per group', () => {
    const projection = projectSidebar(
      projects,
      [
        session({ id: 'a1', projectId: 'p_alpha', archived: true }),
        session({ id: 'b1', projectId: 'p_beta' }),
        session({ id: 'u1', projectId: null, archived: true }),
      ],
      { ...expanded, selectedProjectId: 'p_alpha' },
    );

    expect(projection.projects.find((project) => project.id === 'p_alpha')).toMatchObject({
      sessionCount: 0,
      archivedCount: 1,
    });
    expect(projection.projects.find((project) => project.id === 'p_beta')).toMatchObject({
      sessionCount: 1,
      archivedCount: 0,
    });
    expect(projection.projects.find((project) => project.ungrouped)).toMatchObject({
      sessionCount: 0,
      archivedCount: 1,
    });
    expect(projection.sessionList.rows).toEqual([]);
    expect(projection.sessionList.empty).toBe(true);
    expect(projection.sessionList.emptyMessage).toBe('No Sessions yet');
    expect(projection.sessionList.archived).toEqual({
      count: 1,
      expanded: false,
      rows: [],
      toggleLabel: 'Archived (1)',
    });
    expect('archived' in projection).toBe(false);
  });

  it('keeps the selected empty Project and leaves the selection untouched by activity', () => {
    const projection = projectSidebar(
      [...projects, { id: 'p_empty', name: 'Empty', archived: false }],
      [session({ id: 'b1', projectId: 'p_beta', modifiedAt: '2025-02-01T00:00:00.000Z' })],
      { ...expanded, selectedProjectId: 'p_empty' },
    );

    expect(projection.projects.find((project) => project.selected)?.id).toBe('p_empty');
    expect(projection.sessionList).toMatchObject({
      project: { id: 'p_empty', name: 'Empty', ungrouped: false },
      rows: [],
      empty: true,
      emptyMessage: 'No Sessions yet',
    });
  });

  it('falls back to the focused Session project when the selected Project is gone', () => {
    const projection = projectSidebar(
      projects,
      [session({ id: 'a1', projectId: 'p_alpha' }), session({ id: 'b1', projectId: 'p_beta' })],
      { ...expanded, selectedProjectId: 'p_gone' },
      'b1',
    );

    expect(projection.sessionList.project).toEqual({
      id: 'p_beta',
      name: 'Beta',
      ungrouped: false,
    });
    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['b1']);
  });

  it('falls back to Ungrouped when no Project is selected or focused', () => {
    const projection = projectSidebar(
      projects,
      [
        session({ id: 'a1', projectId: 'p_alpha', modifiedAt: '2025-01-02T00:00:00.000Z' }),
        session({ id: 'u1', projectId: null, modifiedAt: '2025-01-01T00:00:00.000Z' }),
      ],
      { ...expanded, selectedProjectId: 'p_gone' },
    );

    expect(projection.sessionList.project).toEqual({
      id: null,
      name: 'Ungrouped',
      ungrouped: true,
    });
    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['u1']);
  });

  it('treats Sessions with an unknown Project id as Ungrouped', () => {
    const projection = projectSidebar(projects, [session({ id: 'orphan', projectId: 'p_gone' })], {
      ...expanded,
      selectedProjectId: null,
    });

    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['orphan']);
    expect(projection.sessionList.project.ungrouped).toBe(true);
  });

  it('always includes Ungrouped even when empty and no Projects exist', () => {
    const projection = projectSidebar([], [], expanded);

    expect(projection.projects).toHaveLength(1);
    expect(projection.projects[0]).toMatchObject({
      id: null,
      name: 'Ungrouped',
      initial: '∅',
      ungrouped: true,
      selected: true,
      sessionCount: 0,
      archivedCount: 0,
    });
  });

  it('shows Working Directories count only for Projects with more than one distinct directory', () => {
    const multi = projectSidebar(
      projects,
      [
        session({ id: 'a1', projectId: 'p_alpha', workingDirectory: '/work/one' }),
        session({ id: 'a2', projectId: 'p_alpha', workingDirectory: '/work/two' }),
        session({ id: 'a3', projectId: 'p_alpha', workingDirectory: '/work/one' }),
      ],
      { ...expanded, selectedProjectId: 'p_alpha' },
    );
    expect(multi.sessionList.workingDirectoriesLabel).toBe('Working Directories: 2');

    const single = projectSidebar(
      projects,
      [session({ id: 'a1', projectId: 'p_alpha', workingDirectory: '/work/one' })],
      { ...expanded, selectedProjectId: 'p_alpha' },
    );
    expect(single.sessionList.workingDirectoriesLabel).toBeNull();

    const empty = projectSidebar(projects, [], { ...expanded, selectedProjectId: 'p_alpha' });
    expect(empty.sessionList.workingDirectoriesLabel).toBeNull();

    const ungrouped = projectSidebar(
      projects,
      [
        session({ id: 'u1', projectId: null, workingDirectory: '/work/one' }),
        session({ id: 'u2', projectId: null, workingDirectory: '/work/two' }),
      ],
      { ...expanded, selectedProjectId: null },
    );
    expect(ungrouped.sessionList.workingDirectoriesLabel).toBeNull();
  });

  it('gives colliding Project initials a unique label', () => {
    const projection = projectSidebar(
      [
        { id: 'p_alpha', name: 'Alpha', archived: false },
        { id: 'p_apricot', name: 'Apricot', archived: false },
      ],
      [],
      expanded,
    );

    expect(projection.projects.map((project) => project.initial)).toEqual(['A', 'AP', '∅']);
  });
});

describe('projectSidebar selection', () => {
  const sessions = [session({ id: 'a1', projectId: 'p_alpha' })];

  it('selects the clicked Project or Ungrouped without changing other view state', () => {
    const state: SidebarViewState = {
      selectedProjectId: 'p_alpha',
      archivedExpanded: true,
    };

    expect(selectProjectInSidebar(state, 'p_beta')).toEqual({
      selectedProjectId: 'p_beta',
      archivedExpanded: true,
    });
    expect(selectProjectInSidebar(state, null)).toEqual({
      selectedProjectId: null,
      archivedExpanded: true,
    });
  });

  it('always returns the selected group session list', () => {
    const projection = projectSidebar(projects, sessions, {
      ...expanded,
      selectedProjectId: 'p_alpha',
    });

    expect(projection.projects.map((project) => project.id)).toEqual(['p_alpha', 'p_beta', null]);
    expect(projection.sessionList.project.id).toBe('p_alpha');
  });

  it('does not expose a top-level global Archived section on the projection', () => {
    const projection = projectSidebar(
      projects,
      [session({ id: 'a1', projectId: 'p_alpha', archived: true })],
      { ...expanded, selectedProjectId: 'p_alpha' },
    );

    expect('archived' in projection).toBe(false);
    expect(Object.keys(projection)).toEqual(['projects', 'sessionList']);
    expect(projection.sessionList.archived).toMatchObject({ count: 1, expanded: false });
  });
});

describe('projectSidebar per-group Archived section', () => {
  const sessions: SessionSummary[] = [
    session({
      id: 'a1',
      projectId: 'p_alpha',
      archived: true,
      modifiedAt: '2025-01-02T00:00:00.000Z',
    }),
    session({
      id: 'a2',
      projectId: 'p_alpha',
      archived: true,
      title: 'Older alpha',
      workingDirectory: '/work/other',
      modifiedAt: '2025-01-01T00:00:00.000Z',
    }),
    session({
      id: 'b1',
      projectId: 'p_beta',
      archived: true,
      modifiedAt: '2025-01-03T00:00:00.000Z',
    }),
    session({ id: 'live', projectId: 'p_beta' }),
  ];

  it('lists only the selected group archived Sessions newest first with Archived (N)', () => {
    const projection = projectSidebar(projects, sessions, {
      ...expanded,
      selectedProjectId: 'p_alpha',
      archivedExpanded: true,
    });

    expect(projection.sessionList.archived).toEqual({
      count: 2,
      expanded: true,
      rows: [
        {
          id: 'a1',
          title: 'Session a1',
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
        {
          id: 'a2',
          title: 'Older alpha',
          workingDirectory: '/work/other',
          modifiedAt: '2025-01-01T00:00:00.000Z',
        },
      ],
      toggleLabel: 'Archived (2)',
    });
  });

  it('keeps the archived count while the Archived section is closed but hides the rows', () => {
    const projection = projectSidebar(projects, sessions, {
      ...expanded,
      selectedProjectId: 'p_alpha',
    });

    expect(projection.sessionList.archived).toEqual({
      count: 2,
      expanded: false,
      rows: [],
      toggleLabel: 'Archived (2)',
    });
  });

  it('reports an empty Archived section for a group with none archived', () => {
    const projection = projectSidebar(projects, sessions, {
      ...expanded,
      selectedProjectId: 'p_beta',
      archivedExpanded: true,
    });

    expect(projection.sessionList.archived).toEqual({
      count: 1,
      expanded: true,
      rows: [
        {
          id: 'b1',
          title: 'Session b1',
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-01-03T00:00:00.000Z',
        },
      ],
      toggleLabel: 'Archived (1)',
    });
  });

  it('toggles the Archived section without touching focus or selection', () => {
    const state: SidebarViewState = {
      selectedProjectId: 'p_beta',
      archivedExpanded: false,
    };

    expect(toggleArchivedSection(state)).toEqual({ ...state, archivedExpanded: true });
    expect(toggleArchivedSection({ ...state, archivedExpanded: true })).toEqual(state);
  });
});

describe('projectSidebar attention dot semantics', () => {
  const alphaView: SidebarViewState = { ...expanded, selectedProjectId: 'p_alpha' };

  it('keeps idle, running-idle and focused-and-seen Sessions gray', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'dormant', projectId: 'p_alpha' }),
      session({ id: 'running-idle', projectId: 'p_alpha', running: true }),
      session({ id: 'focused-seen', projectId: 'p_alpha', running: true, generating: false }),
    ];

    const projection = projectSidebar(projects, sessions, alphaView, 'focused-seen');
    const rows = projection.sessionList.rows;

    expect(rows.map((row) => row.attention)).toEqual([undefined, undefined, undefined]);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'plain-dot',
      'plain-dot',
      'plain-dot',
    ]);
    expect(rows.some((row) => 'running' in row)).toBe(false);
    expect(
      projection.projects.find((project) => project.id === 'p_alpha')?.attention,
    ).toBeUndefined();
    expect(projection.projects.find((project) => project.id === 'p_alpha')?.selected).toBe(true);
    expect(
      projectAttentionDotClass(
        projection.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBeNull();
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).not.toContain(
      'generating-dot',
    );
    expect(rows.some((row) => 'running' in row)).toBe(false);
    expect(attentionLabel(undefined)).toBe('Idle');
  });

  it('marks generating Sessions with green working dots whether focused or in the background', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'bg', projectId: 'p_alpha', running: true, generating: true }),
      session({ id: 'fg', projectId: 'p_alpha', running: true, generating: true }),
    ];

    const projection = projectSidebar(projects, sessions, alphaView, 'fg');
    const rows = projection.sessionList.rows;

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
    expect(projection.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'generating',
    );
    expect(
      projectAttentionDotClass(
        projection.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBe('rail-generating');
  });

  it('returns a focused Session to gray when its reply finishes', () => {
    const projection = projectSidebar(
      projects,
      [session({ id: 'a1', projectId: 'p_alpha', running: true, generating: false })],
      alphaView,
      'a1',
    );
    const row = projection.sessionList.rows[0];

    expect(row?.focused).toBe(true);
    expect(row?.attention).toBeUndefined();
    expect(sessionAttentionDotClass(row?.attention)).toBe('plain-dot');
    expect(
      projection.projects.find((project) => project.id === 'p_alpha')?.attention,
    ).toBeUndefined();
  });

  it('keeps blue unread attention for a non-focused completed reply and clears it when focused', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', projectId: 'p_alpha', running: true, unread: true }),
    ];

    const unfocused = projectSidebar(projects, sessions, alphaView, 'other-session');
    const unreadRow = unfocused.sessionList.rows[0];
    expect(unreadRow?.focused).toBe(false);
    expect(unreadRow?.attention).toBe('unread');
    expect(attentionLabel(unreadRow?.attention)).toBe('Unread reply');
    expect(sessionAttentionDotClass(unreadRow?.attention)).toBe('attention-dot');
    expect(unfocused.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'unread',
    );
    expect(
      projectAttentionDotClass(
        unfocused.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBe('rail-attention');

    const focused = projectSidebar(projects, sessions, alphaView, 'a1');
    expect(focused.sessionList.rows[0]?.attention).toBeUndefined();
    expect(sessionAttentionDotClass(focused.sessionList.rows[0]?.attention)).toBe('plain-dot');
    expect(
      projectAttentionDotClass(
        focused.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBeNull();
  });

  it('shows the Project rail dot only while a Session in that Project is generating or unread', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'alpha-gen', projectId: 'p_alpha', running: true, generating: true }),
      session({ id: 'beta-idle', projectId: 'p_beta', running: true }),
      session({ id: 'ungrouped-unread', projectId: null, unread: true }),
    ];

    const projection = projectSidebar(projects, sessions, alphaView);
    const attentionFor = (projectId: string | null): SidebarAttention | undefined =>
      projection.projects.find((project) => project.id === projectId)?.attention;

    expect(attentionFor('p_alpha')).toBe('generating');
    expect(attentionFor('p_beta')).toBeUndefined();
    expect(attentionFor(null)).toBe('unread');
    expect(projectAttentionDotClass(attentionFor('p_alpha'))).toBe('rail-generating');
    expect(projectAttentionDotClass(attentionFor('p_beta'))).toBeNull();
    expect(projectAttentionDotClass(attentionFor(null))).toBe('rail-attention');
  });

  it('uses green generating and blue unread dot classes without legacy running classes', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'a1', projectId: 'p_alpha', running: true, generating: true }),
      session({ id: 'a2', projectId: 'p_alpha', running: true }),
      session({ id: 'b1', projectId: 'p_beta', running: true, unread: true }),
      session({ id: 'u1', projectId: null, running: true }),
    ];

    const projection = projectSidebar(projects, sessions, alphaView);
    const dotClasses = projection.sessionList.rows.map((row) =>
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
        projectId: 'p_alpha',
        running: true,
        generating: true,
        unread: true,
        modifiedAt: '2025-01-02T00:00:00.000Z',
      }),
      session({
        id: 'a2',
        projectId: 'p_alpha',
        running: true,
        unread: true,
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
    ];

    const projection = projectSidebar(projects, sessions, alphaView, 'other-session');
    const rows = projection.sessionList.rows;

    expect(rows.map((row) => ({ id: row.id, attention: row.attention }))).toEqual([
      { id: 'a1', attention: 'generating' },
      { id: 'a2', attention: 'unread' },
    ]);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'generating-dot',
      'attention-dot',
    ]);
    expect(projection.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'generating',
    );
    expect(
      projectAttentionDotClass(
        projection.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBe('rail-generating');
  });

  it('carries a Session error for recoverable failures', () => {
    const sessions = [session({ id: 'a1', projectId: 'p_alpha', error: 'Project missing' })];
    const projection = projectSidebar(projects, sessions, alphaView);
    expect(projection.sessionList.rows[0]?.error).toBe('Project missing');
  });

  it('shows Working Directory on Session rows and archived rows', () => {
    const projection = projectSidebar(
      projects,
      [
        session({ id: 'a1', projectId: 'p_alpha', workingDirectory: '/work/alpha' }),
        session({
          id: 'a2',
          projectId: 'p_alpha',
          workingDirectory: '/work/old',
          archived: true,
        }),
      ],
      { ...alphaView, archivedExpanded: true },
    );
    expect(projection.sessionList.rows[0]?.workingDirectory).toBe('/work/alpha');
    expect(projection.sessionList.archived.rows[0]?.workingDirectory).toBe('/work/old');
  });
});

describe('projectSidebar waiting attention', () => {
  const pending: PendingQuestionnaire = {
    id: 'q-1',
    createdAt: '2025-01-04T00:00:00.000Z',
    questions: [{ prompt: 'Which tab?' }, { prompt: 'Which copy?' }],
  };
  const alphaView: SidebarViewState = { ...expanded, selectedProjectId: 'p_alpha' };

  it('marks a Session with a pending Questionnaire as waiting above generating and unread', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'plain', projectId: 'p_alpha', pendingQuestionnaire: pending }),
      session({
        id: 'generating',
        projectId: 'p_alpha',
        generating: true,
        pendingQuestionnaire: pending,
      }),
      session({ id: 'unread', projectId: 'p_alpha', unread: true, pendingQuestionnaire: pending }),
    ];
    const projection = projectSidebar(projects, sessions, alphaView, 'other-session');
    const rows = projection.sessionList.rows;

    expect(rows.map((row) => row.attention)).toEqual(['waiting', 'waiting', 'waiting']);
    expect(rows.map((row) => sessionAttentionDotClass(row.attention))).toEqual([
      'waiting-dot',
      'waiting-dot',
      'waiting-dot',
    ]);
    expect(attentionLabel('waiting')).toBe('Waiting for your answer');
    expect(projection.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'waiting',
    );
    expect(projectAttentionDotClass('waiting')).toBe('rail-waiting');
  });

  it('keeps waiting on a focused Session and on its Project rail', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'focused', projectId: 'p_alpha', pendingQuestionnaire: pending }),
    ];
    const projection = projectSidebar(projects, sessions, alphaView, 'focused');

    expect(projection.sessionList.rows[0]?.attention).toBe('waiting');
    expect(projection.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'waiting',
    );
  });

  it('prefers waiting over generating and unread on the Project rail', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'gen', projectId: 'p_alpha', generating: true }),
      session({ id: 'waiting', projectId: 'p_alpha', pendingQuestionnaire: pending }),
      session({ id: 'unread', projectId: 'p_alpha', unread: true }),
    ];
    const projection = projectSidebar(projects, sessions, alphaView, 'other-session');

    expect(projection.projects.find((project) => project.id === 'p_alpha')?.attention).toBe(
      'waiting',
    );
    expect(
      projectAttentionDotClass(
        projection.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBe('rail-waiting');
  });

  it('marks the Ungrouped rail icon when only an ungrouped Session is waiting', () => {
    const sessions: SessionSummary[] = [
      session({ id: 'beta-gen', projectId: 'p_beta', generating: true }),
      session({
        id: 'ungrouped-waiting',
        projectId: null,
        unread: true,
        pendingQuestionnaire: pending,
      }),
    ];
    const projection = projectSidebar(projects, sessions, alphaView, 'other-session');
    const ungrouped = projection.projects.find((project) => project.id === null);

    expect(ungrouped?.attention).toBe('waiting');
    expect(projectAttentionDotClass(ungrouped?.attention)).toBe('rail-waiting');
    expect(projection.projects.find((project) => project.id === 'p_beta')?.attention).toBe(
      'generating',
    );
  });

  it('does not mark waiting for an archived Session pending Questionnaire', () => {
    const sessions: SessionSummary[] = [
      session({
        id: 'archived',
        projectId: 'p_alpha',
        archived: true,
        pendingQuestionnaire: pending,
      }),
    ];
    const projection = projectSidebar(projects, sessions, {
      ...alphaView,
      archivedExpanded: true,
    });

    expect(projection.sessionList.rows).toHaveLength(0);
    expect(projection.sessionList.archived.rows).toHaveLength(1);
    expect(
      projection.projects.find((project) => project.id === 'p_alpha')?.attention,
    ).toBeUndefined();
  });

  it('falls back to idle attention once the pending Questionnaire is gone', () => {
    const sessions: SessionSummary[] = [session({ id: 'a1', projectId: 'p_alpha' })];
    const projection = projectSidebar(projects, sessions, alphaView, 'a1');
    const row = projection.sessionList.rows[0];

    expect(row?.attention).toBeUndefined();
    expect(sessionAttentionDotClass(row?.attention)).toBe('plain-dot');
    expect(attentionLabel(row?.attention)).toBe('Idle');
    expect(
      projection.projects.find((project) => project.id === 'p_alpha')?.attention,
    ).toBeUndefined();
    expect(
      projectAttentionDotClass(
        projection.projects.find((project) => project.id === 'p_alpha')?.attention,
      ),
    ).toBeNull();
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
    expect(styleSource).toMatch(/\.waiting-dot\s*\{[^}]*background:\s*var\(--amber\)/u);
    expect(styleSource).toMatch(/\.rail-waiting\s*\{[^}]*background:\s*var\(--amber\)/u);
    expect(styleSource).not.toContain('.row-pending-questionnaire');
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
    expect(block('.waiting-dot')).not.toContain('animation');
    expect(block('.rail-waiting')).not.toContain('animation');
    expect(block('.rail-waiting')).toMatch(/width:\s*7px/u);
    expect(block('.rail-waiting')).toMatch(/height:\s*7px/u);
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
        projectId: 'p_alpha',
        running: true,
        queue: { steering: ['now'], followUp: ['one', 'two'] },
      }),
      session({
        id: 'a2',
        projectId: 'p_alpha',
        running: true,
        queue: { steering: [], followUp: [] },
      }),
    ];
    const projection = projectSidebar(
      projects,
      sessions,
      {
        ...expanded,
        selectedProjectId: 'p_alpha',
      },
      'a2',
    );

    const rows = projection.sessionList.rows;
    expect(rows.find((row) => row.id === 'a1')?.queuedCount).toBe(3);
    expect(rows.find((row) => row.id === 'a2')?.queuedCount).toBeUndefined();
  });

  it('omits queuedCount for dormant Sessions without a queue', () => {
    const projection = projectSidebar(
      projects,
      [session({ id: 'a1', projectId: 'p_alpha' })],
      expanded,
    );

    expect(projection.sessionList.rows[0]?.queuedCount).toBeUndefined();
  });
});

describe('Archived Projects in the Sidebar projection', () => {
  const archivedProjects: readonly ProjectSummary[] = [
    { id: 'p_alpha', name: 'Alpha', archived: false },
    { id: 'p_beta', name: 'Beta', archived: true },
    { id: 'p_gamma', name: 'Gamma', archived: false },
  ];
  const mixedSessions: readonly SessionSummary[] = [
    session({ id: 'a1', projectId: 'p_alpha' }),
    session({ id: 'b1', projectId: 'p_beta' }),
    session({ id: 'b2', projectId: 'p_beta', archived: true }),
    session({ id: 'u1', projectId: null }),
  ];

  it('excludes archived Projects from the active project rail and hides their Sessions', () => {
    const projection = projectSidebar(archivedProjects, mixedSessions, {
      ...expanded,
      selectedProjectId: 'p_alpha',
    });

    expect(projection.projects.map((project) => project.id)).toEqual(['p_alpha', 'p_gamma', null]);
    expect(projection.sessionList.rows.map((row) => row.id)).toEqual(['a1']);
    expect(projection.sessionList.archived.count).toBe(0);
  });

  it('falls back to the next active Project when the selected Project is archived', () => {
    const projection = projectSidebar(archivedProjects, mixedSessions, {
      ...expanded,
      selectedProjectId: 'p_beta',
    });

    expect(projection.sessionList.project.id).toBe('p_gamma');

    const lastArchived = projectSidebar(
      [
        { id: 'p_alpha', name: 'Alpha', archived: false },
        { id: 'p_beta', name: 'Beta', archived: true },
      ],
      [],
      { ...expanded, selectedProjectId: 'p_beta' },
    );
    expect(lastArchived.sessionList.project.id).toBe('p_alpha');

    const noneActive = projectSidebar([{ id: 'p_beta', name: 'Beta', archived: true }], [], {
      ...expanded,
      selectedProjectId: 'p_beta',
    });
    expect(noneActive.sessionList.project.ungrouped).toBe(true);
  });

  it('lists archived Projects in original order with read-only Sessions and earlier markers', () => {
    const entries = archivedProjectEntries(archivedProjects, mixedSessions);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'p_beta',
      name: 'Beta',
      initial: 'B',
      sessionCount: 2,
    });
    expect(entries[0]?.sessions.map((entry) => [entry.id, entry.archivedEarlier])).toEqual([
      ['b1', false],
      ['b2', true],
    ]);
  });
});

import { describe, expect, it } from 'vitest';

import {
  PROJECT_NOTES_UNGROUPED_TEXT,
  PROJECT_STATE_MAX_BYTES,
  PROJECT_STATE_MAX_SESSIONS,
  PROJECT_TLDR_UNGROUPED_TEXT,
  buildProjectNotesPayload,
  buildProjectStatePayload,
  buildProjectTldrPayload,
  buildProjectTldrSavePayload,
  parseProjectNotesPayload,
  parseProjectTldrPayload,
  parseProjectTldrSavePayload,
  projectNotesText,
  projectPromptContext,
  projectTldrText,
} from '../src/shared/project-context';
import type {
  ProjectNotesPayload,
  ProjectStatePayload,
  ProjectTldrPayload,
} from '../src/shared/project-context';
import type { ProjectRecord, ProjectSummary } from '../src/shared/project';
import { projectSidebar } from '../src/shared/sidebar';
import type { SessionSummary } from '../src/shared/session';

function session(
  id: string,
  overrides: Partial<SessionSummary> & { readonly modifiedAt: string },
): SessionSummary {
  return {
    id,
    path: `/pi/${id}.jsonl`,
    workingDirectory: '/work/secret-directory',
    projectId: null,
    title: `Session ${id}`,
    archived: false,
    ...overrides,
  };
}

function parsePayload(text: string): ProjectStatePayload {
  return JSON.parse(text) as ProjectStatePayload;
}

describe('Project prompt context wording', () => {
  it('renders the exact in-Project wording when the Project has a TLDR', () => {
    expect(
      projectPromptContext({ id: 'p_3f2a', name: 'Acme', archived: false, hasTldr: true }),
    ).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme" (id: p_3f2a).',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
  });

  it('renders the exact in-Project wording when the Project has no TLDR yet', () => {
    expect(
      projectPromptContext({ id: 'p_3f2a', name: 'Acme', archived: false, hasTldr: false }),
    ).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme" (id: p_3f2a).',
        'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
    expect(projectPromptContext({ id: 'p_3f2a', name: 'Acme', archived: false })).toBe(
      projectPromptContext({ id: 'p_3f2a', name: 'Acme', archived: false, hasTldr: false }),
    );
  });

  it('includes the Project Directory, Project Branch and workflow rule when set', () => {
    expect(
      projectPromptContext({
        id: 'p_teal',
        name: 'Acme',
        archived: false,
        directory: '/work/acme',
        branch: 'feat/teal-kyoto-otter',
        hasTldr: true,
      }),
    ).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme" (id: p_teal).',
        'Project Directory: /work/acme',
        'Project Branch: feat/teal-kyoto-otter',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
  });

  it('places the no-TLDR line after the Project Directory and Branch lines', () => {
    expect(
      projectPromptContext({
        id: 'p_teal',
        name: 'Acme',
        archived: false,
        directory: '/work/acme',
        branch: 'feat/teal-kyoto-otter',
        hasTldr: false,
      }),
    ).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme" (id: p_teal).',
        'Project Directory: /work/acme',
        'Project Branch: feat/teal-kyoto-otter',
        'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
  });

  it('renders the exact Ungrouped wording for null, missing or blank Projects', () => {
    const expected = [
      'Pocockpit Projects: This Session is not in a Project (Ungrouped).',
      'No Project applies to this Session: it is not a member of any Project, and none of the Project Directory, Project Branch, or Project workflow rules apply.',
      'Call all_projects to read the current Projects and Sessions.',
    ].join('\n');
    expect(projectPromptContext(null)).toBe(expected);
    expect(projectPromptContext({ id: '', name: 'Acme', archived: false })).toBe(expected);
    expect(projectPromptContext({ id: 'p_1', name: '   ', archived: false })).toBe(expected);
  });
});

describe('project state payload builder', () => {
  const projects: readonly ProjectSummary[] = [
    { id: 'p_acme', name: 'Acme', archived: false },
    { id: 'p_empty', name: 'Empty', archived: false },
    { id: 'p_beta', name: 'Beta', archived: false },
  ];

  it('emits the exact compact shape in Project creation then recency order with Ungrouped last', () => {
    const sessions: readonly SessionSummary[] = [
      session('u-new', {
        projectId: null,
        title: 'Ungrouped newest',
        modifiedAt: '2025-01-05T00:00:00.000Z',
      }),
      session('b-old', {
        projectId: 'p_beta',
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
      session('a-mid', {
        projectId: 'p_acme',
        modifiedAt: '2025-01-03T00:00:00.000Z',
      }),
      session('a-tie-b', {
        projectId: 'p_acme',
        modifiedAt: '2025-01-04T00:00:00.000Z',
      }),
      session('a-new', {
        projectId: 'p_acme',
        running: true,
        modifiedAt: '2025-01-04T00:00:00.000Z',
      }),
      session('b-new', {
        projectId: 'p_beta',
        archived: true,
        modifiedAt: '2025-01-06T00:00:00.000Z',
      }),
      session('unknown-project', {
        projectId: 'p_deleted',
        modifiedAt: '2025-01-07T00:00:00.000Z',
      }),
    ];

    const text = buildProjectStatePayload({
      projects,
      sessions,
      focusedSessionId: 'a-new',
    });
    const payload = parsePayload(text);

    expect(text).toBe(JSON.stringify(payload));
    expect(Object.keys(payload)).toEqual(['projects', 'sessions']);
    expect(payload.projects).toEqual([
      { id: 'p_acme', name: 'Acme', directory: null, branch: null, hasTldr: false },
      { id: 'p_empty', name: 'Empty', directory: null, branch: null, hasTldr: false },
      { id: 'p_beta', name: 'Beta', directory: null, branch: null, hasTldr: false },
    ]);
    expect(payload.sessions.map((entry) => entry.id)).toEqual([
      'a-new',
      'a-tie-b',
      'a-mid',
      'b-new',
      'b-old',
      'unknown-project',
      'u-new',
    ]);
    expect(payload.sessions[0]).toEqual({
      id: 'a-new',
      title: 'Session a-new',
      projectId: 'p_acme',
      archived: false,
      running: true,
      focused: true,
      modifiedAt: '2025-01-04T00:00:00.000Z',
    });
    expect(payload.sessions.find((entry) => entry.id === 'b-new')).toMatchObject({
      projectId: 'p_beta',
      archived: true,
      running: false,
      focused: false,
    });
    expect(payload.sessions.find((entry) => entry.id === 'unknown-project')?.projectId).toBeNull();
    expect(payload.sessions.find((entry) => entry.id === 'u-new')?.projectId).toBeNull();
    expect(Object.keys(payload.sessions[0] ?? {})).toEqual([
      'id',
      'title',
      'projectId',
      'archived',
      'running',
      'focused',
      'modifiedAt',
    ]);
    expect(text).not.toContain('/work/secret-directory');
    expect(text).not.toContain('/pi/');
    expect(text).not.toContain('workingDirectory');
    expect(text).not.toContain('path');
    expect('truncated' in payload).toBe(false);
    expect('projectsTotal' in payload).toBe(false);
    expect('sessionsTotal' in payload).toBe(false);
  });

  it('includes each Project directory and branch in the state payload', () => {
    const text = buildProjectStatePayload({
      projects: [
        {
          id: 'p_teal',
          name: 'Teal',
          archived: false,
          directory: '/work/teal',
          branch: 'feat/teal-kyoto-otter',
        },
        { id: 'p_legacy', name: 'Legacy', archived: false },
      ],
      sessions: [],
      focusedSessionId: null,
    });
    expect(parsePayload(text).projects).toEqual([
      {
        id: 'p_teal',
        name: 'Teal',
        directory: '/work/teal',
        branch: 'feat/teal-kyoto-otter',
        hasTldr: false,
      },
      { id: 'p_legacy', name: 'Legacy', directory: null, branch: null, hasTldr: false },
    ]);
  });

  it('marks hasTldr true for a Project with a TLDR and false for one without', () => {
    const projectsWithTldr: readonly ProjectRecord[] = [
      {
        id: 'p_with',
        name: 'With',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
        tldr: { paragraph: 'Ledger sync ships payout reconciliation across teams.' },
      },
      {
        id: 'p_blank',
        name: 'Blank',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
        tldr: { paragraph: '   ' },
      },
      {
        id: 'p_none',
        name: 'None',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    ];
    const text = buildProjectStatePayload({
      projects: projectsWithTldr,
      sessions: [],
      focusedSessionId: null,
    });
    expect(parsePayload(text).projects).toEqual([
      { id: 'p_with', name: 'With', directory: null, branch: null, hasTldr: true },
      { id: 'p_blank', name: 'Blank', directory: null, branch: null, hasTldr: false },
      { id: 'p_none', name: 'None', directory: null, branch: null, hasTldr: false },
    ]);
    expect(text).not.toContain('payout reconciliation');
  });

  it('uses the same recency comparator and tie-break as the Sidebar projection', () => {
    const sessions: readonly SessionSummary[] = [
      session('z', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
      session('a', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
      session('invalid', { projectId: 'p_acme', modifiedAt: 'not-a-date' }),
      session('newest', { projectId: 'p_acme', modifiedAt: '2025-01-03T00:00:00.000Z' }),
    ];
    const payload = parsePayload(
      buildProjectStatePayload({ projects, sessions, focusedSessionId: null }),
    );
    const projection = projectSidebar(projects, sessions, { selectedProjectId: 'p_acme' });

    expect(payload.sessions.map((entry) => entry.id)).toEqual(['newest', 'a', 'z', 'invalid']);
    expect(projection.sessionList.rows.map((row) => row.id)).toEqual([
      'newest',
      'a',
      'z',
      'invalid',
    ]);
  });

  it('handles an empty catalog and deterministic recency ties', () => {
    expect(buildProjectStatePayload({ projects: [], sessions: [], focusedSessionId: null })).toBe(
      '{"projects":[],"sessions":[]}',
    );

    const payload = parsePayload(
      buildProjectStatePayload({
        projects: [],
        sessions: [
          session('z', { modifiedAt: 'not-a-date' }),
          session('a', { modifiedAt: 'not-a-date' }),
          session('m', { modifiedAt: '2025-01-01T00:00:00.000Z' }),
        ],
        focusedSessionId: null,
      }),
    );
    expect(payload.sessions.map((entry) => entry.id)).toEqual(['m', 'a', 'z']);
  });

  it('caps at 200 Sessions and marks truncation only when Sessions were dropped', () => {
    const atLimit = Array.from({ length: PROJECT_STATE_MAX_SESSIONS }, (_, index) =>
      session(`s${String(index).padStart(3, '0')}`, { modifiedAt: '2025-01-01T00:00:00.000Z' }),
    );
    const exact = parsePayload(
      buildProjectStatePayload({ projects: [], sessions: atLimit, focusedSessionId: null }),
    );
    expect(exact.sessions).toHaveLength(PROJECT_STATE_MAX_SESSIONS);
    expect('truncated' in exact).toBe(false);

    const over = parsePayload(
      buildProjectStatePayload({
        projects: [{ id: 'p_one', name: 'One', archived: false }],
        sessions: [...atLimit, session('s999', { modifiedAt: '2025-01-01T00:00:00.000Z' })],
        focusedSessionId: null,
      }),
    );
    expect(over.sessions).toHaveLength(PROJECT_STATE_MAX_SESSIONS);
    expect(over.sessions[0]?.id).toBe('s000');
    expect(over.sessions.at(-1)?.id).toBe('s199');
    expect(over.projects).toEqual([
      { id: 'p_one', name: 'One', directory: null, branch: null, hasTldr: false },
    ]);
    expect(over.truncated).toBe(true);
    expect(over.projectsTotal).toBe(1);
    expect(over.sessionsTotal).toBe(201);
  });

  it('filters to one Project and its Sessions including archived ones when projectId is given', () => {
    const sessions: readonly SessionSummary[] = [
      session('a-active', {
        projectId: 'p_acme',
        modifiedAt: '2025-01-03T00:00:00.000Z',
      }),
      session('a-archived', {
        projectId: 'p_acme',
        archived: true,
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
      session('b-active', {
        projectId: 'p_beta',
        modifiedAt: '2025-01-04T00:00:00.000Z',
      }),
      session('u-new', {
        projectId: null,
        modifiedAt: '2025-01-05T00:00:00.000Z',
      }),
      session('orphan', {
        projectId: 'p_deleted',
        modifiedAt: '2025-01-06T00:00:00.000Z',
      }),
    ];
    const text = buildProjectStatePayload(
      { projects, sessions, focusedSessionId: 'b-active' },
      { projectId: 'p_acme' },
    );
    const payload = parsePayload(text);

    expect(text).toBe(JSON.stringify(payload));
    expect(payload.projects).toEqual([
      { id: 'p_acme', name: 'Acme', directory: null, branch: null, hasTldr: false },
    ]);
    expect(payload.sessions.map((entry) => entry.id)).toEqual(['a-active', 'a-archived']);
    expect(payload.sessions[1]).toMatchObject({ archived: true, focused: false });
    expect('truncated' in payload).toBe(false);
    expect('projectsTotal' in payload).toBe(false);
    expect('sessionsTotal' in payload).toBe(false);

    const trimmed = buildProjectStatePayload(
      { projects, sessions, focusedSessionId: null },
      { projectId: '  p_beta  ' },
    );
    expect(parsePayload(trimmed).sessions.map((entry) => entry.id)).toEqual(['b-active']);

    const unknown = buildProjectStatePayload(
      { projects, sessions, focusedSessionId: null },
      { projectId: 'p_missing' },
    );
    expect(unknown).toBe('{"projects":[],"sessions":[]}');
  });

  it('treats a missing, empty or whitespace-only projectId as no filter', () => {
    const sessions: readonly SessionSummary[] = [
      session('b', { projectId: 'p_beta', modifiedAt: '2025-01-04T00:00:00.000Z' }),
      session('a', { projectId: 'p_acme', modifiedAt: '2025-01-03T00:00:00.000Z' }),
      session('u', { projectId: null, modifiedAt: '2025-01-05T00:00:00.000Z' }),
    ];
    const expected = buildProjectStatePayload({ projects, sessions, focusedSessionId: null });
    expect(buildProjectStatePayload({ projects, sessions, focusedSessionId: null }, {})).toBe(
      expected,
    );
    expect(
      buildProjectStatePayload({ projects, sessions, focusedSessionId: null }, { projectId: '' }),
    ).toBe(expected);
    expect(
      buildProjectStatePayload(
        { projects, sessions, focusedSessionId: null },
        { projectId: '   ' },
      ),
    ).toBe(expected);
  });

  it('reports truncation totals for the filtered set', () => {
    const many = Array.from({ length: PROJECT_STATE_MAX_SESSIONS + 1 }, (_, index) =>
      session(`a-${String(index).padStart(3, '0')}`, {
        projectId: 'p_acme',
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
    );
    const other = session('b-1', {
      projectId: 'p_beta',
      modifiedAt: '2025-01-09T00:00:00.000Z',
    });
    const payload = parsePayload(
      buildProjectStatePayload(
        { projects, sessions: [...many, other], focusedSessionId: null },
        { projectId: 'p_acme' },
      ),
    );
    expect(payload.projects).toEqual([
      { id: 'p_acme', name: 'Acme', directory: null, branch: null, hasTldr: false },
    ]);
    expect(payload.sessions).toHaveLength(PROJECT_STATE_MAX_SESSIONS);
    expect(payload.sessions.some((entry) => entry.id === 'b-1')).toBe(false);
    expect(payload.truncated).toBe(true);
    expect(payload.projectsTotal).toBe(1);
    expect(payload.sessionsTotal).toBe(PROJECT_STATE_MAX_SESSIONS + 1);
  });

  it('drops whole trailing Sessions to stay within the 50 KB limit while keeping Projects complete', () => {
    const longTitle = 'x'.repeat(400);
    const sessions = Array.from({ length: PROJECT_STATE_MAX_SESSIONS }, (_, index) =>
      session(`big-${String(index).padStart(3, '0')}`, {
        title: longTitle,
        projectId: 'p_one',
        modifiedAt: '2025-01-01T00:00:00.000Z',
      }),
    );
    const text = buildProjectStatePayload({
      projects: [
        { id: 'p_one', name: 'One', archived: false },
        { id: 'p_two', name: 'Two', archived: false },
      ],
      sessions,
      focusedSessionId: null,
    });
    const payload = parsePayload(text);

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(PROJECT_STATE_MAX_BYTES);
    expect(payload.projects).toEqual([
      { id: 'p_one', name: 'One', directory: null, branch: null, hasTldr: false },
      { id: 'p_two', name: 'Two', directory: null, branch: null, hasTldr: false },
    ]);
    expect(payload.truncated).toBe(true);
    expect(payload.projectsTotal).toBe(2);
    expect(payload.sessionsTotal).toBe(PROJECT_STATE_MAX_SESSIONS);
    expect(payload.sessions.length).toBeGreaterThan(0);
    expect(payload.sessions.length).toBeLessThan(PROJECT_STATE_MAX_SESSIONS);
    expect(payload.sessions[0]?.id).toBe('big-000');
  });
});

describe('project_notes payload', () => {
  const notesProjects: readonly ProjectRecord[] = [
    {
      id: 'p_acme',
      name: 'Acme',
      notes: 'Ship small PRs.\nAsk before reading notes.',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
    {
      id: 'p_empty',
      name: 'Empty',
      notes: '',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
    {
      id: 'p_blank',
      name: 'Blank',
      notes: '   \n\t ',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
  ];
  const notesSessions: readonly SessionSummary[] = [
    session('a1', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    session('e1', { projectId: 'p_empty', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    session('b1', { projectId: 'p_blank', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    session('u1', { projectId: null, modifiedAt: '2025-01-02T00:00:00.000Z' }),
    session('orphan', { projectId: 'p_missing', modifiedAt: '2025-01-02T00:00:00.000Z' }),
  ];
  const catalog = { projects: notesProjects, sessions: notesSessions };

  function notesPayload(sessionId: string): ProjectNotesPayload {
    const parsed = parseProjectNotesPayload(buildProjectNotesPayload(catalog, sessionId));
    if (parsed === null) {
      throw new Error(`expected a valid project_notes payload for ${sessionId}`);
    }
    return parsed;
  }

  it('builds the live Project name and notes for the calling Session', () => {
    expect(buildProjectNotesPayload(catalog, 'a1')).toBe(
      '{"status":"project","project":{"id":"p_acme","name":"Acme"},"notes":"Ship small PRs.\\nAsk before reading notes."}',
    );
    expect(notesPayload('a1')).toEqual({
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      notes: 'Ship small PRs.\nAsk before reading notes.',
    });
  });

  it('keeps empty and whitespace notes on the Project payload', () => {
    expect(notesPayload('e1')).toEqual({
      status: 'project',
      project: { id: 'p_empty', name: 'Empty' },
      notes: '',
    });
    expect(notesPayload('b1')).toEqual({
      status: 'project',
      project: { id: 'p_blank', name: 'Blank' },
      notes: '   \n\t ',
    });
  });

  it('builds the Ungrouped payload for ungrouped, unknown, or orphaned Sessions', () => {
    expect(buildProjectNotesPayload(catalog, 'u1')).toBe('{"status":"ungrouped"}');
    expect(notesPayload('orphan')).toEqual({ status: 'ungrouped' });
    expect(notesPayload('missing-session')).toEqual({ status: 'ungrouped' });
  });

  it('rejects malformed payload text', () => {
    for (const text of [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '"ungrouped"',
      '{"status":"unknown"}',
      '{"status":"project"}',
      '{"status":"project","project":null,"notes":"x"}',
      '{"status":"project","project":[],"notes":"x"}',
      '{"status":"project","project":{"id":"","name":"Acme"},"notes":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"  "},"notes":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"}}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"notes":7}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"notes":null}',
    ]) {
      expect(parseProjectNotesPayload(text)).toBeNull();
    }
  });

  it('renders readable notes text, a no-notes message and an Ungrouped message', () => {
    expect(
      projectNotesText({
        status: 'project',
        project: { id: 'p_acme', name: 'Acme' },
        notes: 'Ship small PRs.\nAsk before reading notes.',
      }),
    ).toBe('Project: Acme\nNotes:\nShip small PRs.\nAsk before reading notes.');
    expect(
      projectNotesText({ status: 'project', project: { id: 'p_empty', name: 'Empty' }, notes: '' }),
    ).toBe('Project "Empty" has no notes.');
    expect(
      projectNotesText({
        status: 'project',
        project: { id: 'p_blank', name: 'Blank' },
        notes: '  \n\t ',
      }),
    ).toBe('Project "Blank" has no notes.');
    expect(projectNotesText({ status: 'ungrouped' })).toBe(PROJECT_NOTES_UNGROUPED_TEXT);
  });
});

describe('Project TLDR tool payload, parser and text', () => {
  const PARAGRAPH =
    'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';

  it('builds a project payload from the live Project TLDR or an ungrouped payload', () => {
    const projects: readonly ProjectRecord[] = [
      {
        id: 'p_acme',
        name: 'Acme',
        notes: 'Ship small PRs.',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
        tldr: { paragraph: `  ${PARAGRAPH}  ` },
      },
      {
        id: 'p_empty',
        name: 'Empty',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    ];
    const sessions: readonly SessionSummary[] = [
      session('a1', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
      session('a2', { projectId: 'p_empty', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    ];
    const catalog = { projects, sessions };

    expect(JSON.parse(buildProjectTldrPayload(catalog, 'a1'))).toEqual({
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      paragraph: PARAGRAPH,
    });
    expect(JSON.parse(buildProjectTldrPayload(catalog, 'a2'))).toEqual({
      status: 'project',
      project: { id: 'p_empty', name: 'Empty' },
      paragraph: null,
    });
    expect(JSON.parse(buildProjectTldrPayload(catalog, 'missing'))).toEqual({
      status: 'ungrouped',
    });
  });

  it('parses valid TLDR payloads strictly', () => {
    expect(
      parseProjectTldrPayload(
        JSON.stringify({
          status: 'project',
          project: { id: 'p_acme', name: 'Acme' },
          paragraph: PARAGRAPH,
        }),
      ),
    ).toEqual({
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      paragraph: PARAGRAPH,
    });
    expect(
      parseProjectTldrPayload(
        JSON.stringify({
          status: 'project',
          project: { id: 'p_acme', name: 'Acme' },
          paragraph: null,
        }),
      ),
    ).toEqual({ status: 'project', project: { id: 'p_acme', name: 'Acme' }, paragraph: null });
    expect(
      parseProjectTldrPayload(
        JSON.stringify({
          status: 'project',
          project: { id: 'p_acme', name: 'Acme' },
          paragraph: '  ',
        }),
      ),
    ).toEqual({ status: 'project', project: { id: 'p_acme', name: 'Acme' }, paragraph: null });
    expect(parseProjectTldrPayload('{"status":"ungrouped"}')).toEqual({ status: 'ungrouped' });
  });

  it('rejects malformed TLDR payloads', () => {
    for (const text of [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '{"status":"unknown"}',
      '{"status":"project"}',
      '{"status":"project","project":null,"paragraph":"x"}',
      '{"status":"project","project":{"id":"","name":"Acme"},"paragraph":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"  "},"paragraph":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"}}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"paragraph":7}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"paragraph":{}}',
    ]) {
      expect(parseProjectTldrPayload(text)).toBeNull();
    }
  });

  it('renders the current TLDR paragraph, a no-TLDR message and an Ungrouped message', () => {
    const payload: ProjectTldrPayload = {
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      paragraph: PARAGRAPH,
    };
    expect(projectTldrText(payload)).toBe(`Project: Acme\nTL;DR:\n${PARAGRAPH}`);
    expect(
      projectTldrText({
        status: 'project',
        project: { id: 'p_1', name: 'Empty' },
        paragraph: null,
      }),
    ).toBe('Project "Empty" has no TL;DR yet.');
    expect(projectTldrText({ status: 'ungrouped' })).toBe(PROJECT_TLDR_UNGROUPED_TEXT);
  });
});

describe('Project TLDR save payload', () => {
  it('round-trips saved, ungrouped and failed statuses', () => {
    for (const status of ['saved', 'ungrouped', 'failed'] as const) {
      const payload = buildProjectTldrSavePayload(status);
      expect(JSON.parse(payload)).toEqual({ status });
      expect(parseProjectTldrSavePayload(payload)).toBe(status);
    }
  });

  it('rejects malformed save payloads', () => {
    for (const text of [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '{"status":"unknown"}',
      '{"status":7}',
      '{"status":true}',
    ]) {
      expect(parseProjectTldrSavePayload(text)).toBeNull();
    }
  });
});

describe('Project TLDR stays out of prompts, project state payloads and project_notes', () => {
  const PARAGRAPH =
    'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
  const project: ProjectRecord = {
    id: 'p_acme',
    name: 'Acme',
    notes: 'Ship small PRs.',
    archived: false,
    directory: null,
    branch: null,
    initialRepoPaths: [],
    tldr: { paragraph: PARAGRAPH },
  };

  it('never renders the TLDR in the prompt section', () => {
    const text = projectPromptContext(project);
    expect(text).toBe(
      projectPromptContext({ id: 'p_acme', name: 'Acme', archived: false, hasTldr: true }),
    );
    expect(text).not.toContain(PARAGRAPH);
    expect(text).not.toContain('This Project has no TLDR yet');
  });

  it('renders the no-TLDR prompt line only when the Project has no TLDR', () => {
    const withoutTldr: ProjectRecord = {
      id: 'p_acme',
      name: 'Acme',
      notes: '',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    };
    expect(projectPromptContext(withoutTldr)).toBe(
      projectPromptContext({ id: 'p_acme', name: 'Acme', archived: false, hasTldr: false }),
    );
    expect(projectPromptContext(withoutTldr)).toContain(
      'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
    );
    const blankTldr: ProjectRecord = { ...withoutTldr, tldr: { paragraph: '   ' } };
    expect(projectPromptContext(blankTldr)).toBe(projectPromptContext(withoutTldr));
  });

  it('never includes the TLDR in current_project or all_projects payloads', () => {
    const sessions: readonly SessionSummary[] = [
      session('a1', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    ];
    const text = buildProjectStatePayload({
      projects: [project],
      sessions,
      focusedSessionId: null,
    });
    expect(JSON.parse(text)).toEqual({
      projects: [{ id: 'p_acme', name: 'Acme', directory: null, branch: null, hasTldr: true }],
      sessions: [
        {
          id: 'a1',
          title: 'Session a1',
          projectId: 'p_acme',
          archived: false,
          running: false,
          focused: false,
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    expect(text).not.toContain(PARAGRAPH);
    expect(text).not.toContain('paragraph');
  });

  it('never includes the TLDR in project_notes payloads or text', () => {
    const payloadText = buildProjectNotesPayload(
      {
        projects: [project],
        sessions: [session('a1', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' })],
      },
      'a1',
    );
    expect(payloadText).not.toContain(PARAGRAPH);
    expect(JSON.parse(payloadText)).toEqual({
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      notes: 'Ship small PRs.',
    });
    const parsed = parseProjectNotesPayload(payloadText);
    if (parsed === null) {
      throw new Error('expected a project notes payload');
    }
    expect(projectNotesText(parsed)).toBe('Project: Acme\nNotes:\nShip small PRs.');
    expect(projectNotesText(parsed)).not.toContain(PARAGRAPH);
  });
});

describe('Project notes stay out of prompts and project state payloads', () => {
  it('never renders notes in the prompt section', () => {
    const project: ProjectRecord = {
      id: 'p_acme',
      name: 'Acme',
      notes: 'Ship small PRs.\nAsk before reading notes.',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    };
    const text = projectPromptContext(project);
    expect(text).toBe(projectPromptContext({ id: 'p_acme', name: 'Acme', archived: false }));
    expect(text).not.toContain('Ship small PRs.');
  });

  it('never includes notes in the project state payload', () => {
    const projects: readonly ProjectRecord[] = [
      {
        id: 'p_acme',
        name: 'Acme',
        notes: 'Ship small PRs.\nAsk before reading notes.',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
      {
        id: 'p_empty',
        name: 'Empty',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    ];
    const sessions: readonly SessionSummary[] = [
      session('a1', { projectId: 'p_acme', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    ];
    const text = buildProjectStatePayload({ projects, sessions, focusedSessionId: null });
    expect(JSON.parse(text)).toEqual({
      projects: [
        { id: 'p_acme', name: 'Acme', directory: null, branch: null, hasTldr: false },
        { id: 'p_empty', name: 'Empty', directory: null, branch: null, hasTldr: false },
      ],
      sessions: [
        {
          id: 'a1',
          title: 'Session a1',
          projectId: 'p_acme',
          archived: false,
          running: false,
          focused: false,
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    expect(text).not.toContain('Ship small PRs.');
    expect(text).not.toContain('notes');
  });
});

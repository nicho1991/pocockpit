import { describe, expect, it } from 'vitest';

import {
  EMPTY_DRAFT,
  canSendDraft,
  defaultDraftTargetProjectId,
  defaultDraftWorkingDirectory,
  draftForNewSession,
  isDraftEmpty,
  openDraft,
  projectDraft,
  setDraftPrompt,
  setDraftTargetProject,
  setDraftWorkingDirectory,
  shouldConfirmDiscard,
} from '../src/shared/draft';
import { projectSidebar } from '../src/shared/sidebar';
import type { ProjectSummary } from '../src/shared/project';
import type { SessionSummary } from '../src/shared/session';

const projects: readonly ProjectSummary[] = [
  { id: 'p_alpha', name: 'Alpha', archived: false },
  { id: 'p_beta', name: 'Beta', archived: false },
];

describe('Draft Session state', () => {
  it('opens one Draft at a time and keeps an existing Draft', () => {
    const first = openDraft(null);
    expect(first).toEqual(EMPTY_DRAFT);
    expect(openDraft(null)).toEqual({
      workingDirectory: null,
      targetProjectId: null,
      prompt: '',
    });

    const edited = setDraftPrompt(setDraftWorkingDirectory(first, '/work/alpha'), 'Fix the tests');
    expect(openDraft(edited)).toBe(edited);
  });

  it('holds a chosen Working Directory in the Draft only and normalizes the path', () => {
    expect(setDraftWorkingDirectory(EMPTY_DRAFT, ' /work/new/ ')).toEqual({
      workingDirectory: '/work/new',
      targetProjectId: null,
      prompt: '',
    });
    expect(setDraftWorkingDirectory(EMPTY_DRAFT, '/')).toEqual({
      workingDirectory: '/',
      targetProjectId: null,
      prompt: '',
    });
    expect(setDraftWorkingDirectory(EMPTY_DRAFT, '   ')).toEqual(EMPTY_DRAFT);
    expect(setDraftWorkingDirectory(EMPTY_DRAFT, null)).toEqual(EMPTY_DRAFT);
  });

  it('keeps Working Directory and target Project independent and clearable', () => {
    const withDirectory = setDraftWorkingDirectory(EMPTY_DRAFT, '/work/alpha');
    const withTarget = setDraftTargetProject(withDirectory, 'p_beta');
    expect(withTarget).toEqual({
      workingDirectory: '/work/alpha',
      targetProjectId: 'p_beta',
      prompt: '',
    });
    expect(setDraftWorkingDirectory(withTarget, '/work/gamma')).toEqual({
      workingDirectory: '/work/gamma',
      targetProjectId: 'p_beta',
      prompt: '',
    });
    expect(setDraftTargetProject(withTarget, null)).toEqual({
      workingDirectory: '/work/alpha',
      targetProjectId: null,
      prompt: '',
    });
    expect(setDraftTargetProject(withTarget, '   ')).toEqual({
      workingDirectory: '/work/alpha',
      targetProjectId: null,
      prompt: '',
    });
  });

  it('disables Send until a Working Directory and a non-empty prompt are present', () => {
    expect(canSendDraft(EMPTY_DRAFT)).toBe(false);
    expect(canSendDraft(setDraftWorkingDirectory(EMPTY_DRAFT, '/work/alpha'))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, 'Fix it'))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, '   \n\t '))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, '\n  \t'))).toBe(false);

    const ready = setDraftPrompt(setDraftWorkingDirectory(EMPTY_DRAFT, '/work/new'), 'Fix it');
    expect(canSendDraft(ready)).toBe(true);
  });

  it('treats whitespace-only prompts as empty for Send', () => {
    const draft = setDraftPrompt(setDraftWorkingDirectory(EMPTY_DRAFT, '/work/alpha'), '   \n  ');
    expect(canSendDraft(draft)).toBe(false);
  });

  it('requires confirmation before discarding a non-empty Draft only', () => {
    expect(isDraftEmpty(EMPTY_DRAFT)).toBe(true);
    expect(shouldConfirmDiscard(EMPTY_DRAFT)).toBe(false);
    expect(shouldConfirmDiscard(setDraftPrompt(EMPTY_DRAFT, '   '))).toBe(false);
    expect(shouldConfirmDiscard(setDraftWorkingDirectory(EMPTY_DRAFT, '/work/alpha'))).toBe(true);
    expect(shouldConfirmDiscard(setDraftPrompt(EMPTY_DRAFT, 'work'))).toBe(true);
  });

  it('projects the Working Directory chooser, target Project picker and Send gating', () => {
    const draft = setDraftPrompt(
      setDraftTargetProject(setDraftWorkingDirectory(EMPTY_DRAFT, '/work/beta'), 'p_beta'),
      'Add a toggle',
    );
    const projection = projectDraft(draft, projects);

    expect(projection).toEqual({
      workingDirectory: '/work/beta',
      workingDirectoryLabel: '/work/beta',
      chosen: true,
      prompt: 'Add a toggle',
      canSend: true,
      confirmOnDiscard: true,
      targetProjectId: 'p_beta',
      targetLabel: 'Beta',
      projectOptions: [
        { id: 'p_alpha', name: 'Alpha', ungrouped: false, selected: false },
        { id: 'p_beta', name: 'Beta', ungrouped: false, selected: true },
        { id: null, name: 'Ungrouped', ungrouped: true, selected: false },
      ],
    });
  });

  it('projects a deleted target Project as Ungrouped', () => {
    const draft = setDraftTargetProject(
      setDraftWorkingDirectory(EMPTY_DRAFT, '/work/new'),
      'p_gone',
    );
    const projection = projectDraft(draft, projects);

    expect(projection.targetProjectId).toBeNull();
    expect(projection.targetLabel).toBe('Ungrouped');
    expect(projection.canSend).toBe(false);
    expect(projection.projectOptions.at(-1)).toEqual({
      id: null,
      name: 'Ungrouped',
      ungrouped: true,
      selected: true,
    });
    expect(projection.projectOptions.slice(0, 2).every((option) => !option.selected)).toBe(true);
  });

  it('labels an unchosen Working Directory chooser', () => {
    const projection = projectDraft(EMPTY_DRAFT, projects);
    expect(projection.workingDirectory).toBeNull();
    expect(projection.workingDirectoryLabel).toBe('No Working Directory');
    expect(projection.chosen).toBe(false);
    expect(projection.confirmOnDiscard).toBe(false);
    expect(projection.targetProjectId).toBeNull();
    expect(projection.targetLabel).toBe('Ungrouped');
  });
});

describe('Draft Session defaults', () => {
  it('preselects the selected Project or Ungrouped and validates it against the catalog', () => {
    expect(defaultDraftTargetProjectId('p_alpha', projects)).toBe('p_alpha');
    expect(defaultDraftTargetProjectId(null, projects)).toBeNull();
    expect(defaultDraftTargetProjectId('p_gone', projects)).toBeNull();
    expect(defaultDraftTargetProjectId('p_alpha', [])).toBeNull();
  });

  it('defaults the Working Directory to the last used directory when present', () => {
    expect(defaultDraftWorkingDirectory(' /work/beta/ ')).toBe('/work/beta');
    expect(defaultDraftWorkingDirectory(null)).toBeNull();
    expect(defaultDraftWorkingDirectory('   ')).toBeNull();
  });

  it('builds Draft defaults from the Sidebar projection selection', () => {
    const sessions: SessionSummary[] = [
      {
        id: 'a1',
        path: '/sessions/a1.jsonl',
        workingDirectory: '/work/alpha',
        projectId: 'p_alpha',
        title: 'Alpha',
        modifiedAt: '2025-01-02T00:00:00.000Z',
        archived: false,
      },
    ];
    const projection = projectSidebar(projects, sessions, {
      selectedProjectId: 'p_beta',
    });
    expect(defaultDraftTargetProjectId('p_beta', projects)).toBe('p_beta');
    expect(defaultDraftTargetProjectId(null, projects)).toBeNull();
    expect(projection.sessionList.project).toEqual({
      id: 'p_beta',
      name: 'Beta',
      ungrouped: false,
    });

    const draft = setDraftPrompt(
      setDraftTargetProject(
        setDraftWorkingDirectory(EMPTY_DRAFT, defaultDraftWorkingDirectory('/work/last')),
        defaultDraftTargetProjectId('p_beta', projects),
      ),
      'Add a toggle',
    );
    expect(canSendDraft(draft)).toBe(true);
    expect(projectDraft(draft, projects).targetProjectId).toBe('p_beta');
    expect(projectDraft(draft, projects).projectOptions[1]?.selected).toBe(true);
  });
});

describe('New Session affordance targeting an open Draft', () => {
  it('opens a fresh Draft with the requested target and last Working Directory', () => {
    expect(draftForNewSession(null, 'p_beta', '/work/last', projects)).toEqual({
      workingDirectory: '/work/last',
      targetProjectId: 'p_beta',
      prompt: '',
    });
    expect(draftForNewSession(null, null, null, projects)).toEqual(EMPTY_DRAFT);
    expect(draftForNewSession(null, 'p_gone', '/work/last', projects)).toEqual({
      workingDirectory: '/work/last',
      targetProjectId: null,
      prompt: '',
    });
  });

  it('retargets an open Draft without losing its prompt or chosen Working Directory', () => {
    const open = setDraftPrompt(
      setDraftWorkingDirectory(setDraftTargetProject(EMPTY_DRAFT, 'p_alpha'), '/work/chosen'),
      'Keep this prompt',
    );

    expect(draftForNewSession(open, 'p_beta', '/work/last', projects)).toEqual({
      workingDirectory: '/work/chosen',
      targetProjectId: 'p_beta',
      prompt: 'Keep this prompt',
    });
    expect(draftForNewSession(open, null, '/work/last', projects)).toEqual({
      workingDirectory: '/work/chosen',
      targetProjectId: null,
      prompt: 'Keep this prompt',
    });
  });

  it('fills an unset Working Directory from the last used one and keeps explicit Ungrouped', () => {
    const open = setDraftPrompt(setDraftTargetProject(EMPTY_DRAFT, 'p_alpha'), 'Draft text');

    expect(draftForNewSession(open, null, '/work/last', projects)).toEqual({
      workingDirectory: '/work/last',
      targetProjectId: null,
      prompt: 'Draft text',
    });
    expect(draftForNewSession(open, 'p_beta', null, projects)).toEqual({
      workingDirectory: null,
      targetProjectId: 'p_beta',
      prompt: 'Draft text',
    });
  });
});

describe('Draft Session targets with Archived Projects', () => {
  const mixedProjects: readonly ProjectSummary[] = [
    { id: 'p_active', name: 'Active', archived: false },
    { id: 'p_archived', name: 'Archived', archived: true },
  ];

  it('excludes archived Projects from options and falls back to Ungrouped', () => {
    const projection = projectDraft(
      { workingDirectory: '/work', targetProjectId: 'p_archived', prompt: 'Hello' },
      mixedProjects,
    );

    expect(projection.targetProjectId).toBeNull();
    expect(projection.targetLabel).toBe('Ungrouped');
    expect(projection.projectOptions.map((option) => [option.id, option.selected])).toEqual([
      ['p_active', false],
      [null, true],
    ]);
  });

  it('rejects an archived Project as the default or new-session target', () => {
    expect(defaultDraftTargetProjectId('p_archived', mixedProjects)).toBeNull();
    expect(defaultDraftTargetProjectId('p_active', mixedProjects)).toBe('p_active');

    const draft = draftForNewSession(
      { workingDirectory: '/work', targetProjectId: 'p_archived', prompt: 'Keep me' },
      'p_archived',
      null,
      mixedProjects,
    );
    expect(draft).toEqual({
      workingDirectory: '/work',
      targetProjectId: null,
      prompt: 'Keep me',
    });
  });
});

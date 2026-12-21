import { describe, expect, it } from 'vitest';

import {
  EMPTY_DRAFT,
  canSendDraft,
  defaultDraftDirectory,
  isDraftEmpty,
  openDraft,
  projectDraft,
  setDraftDirectory,
  setDraftPrompt,
  shouldConfirmDiscard,
} from '../src/shared/draft';
import { projectSidebar } from '../src/shared/sidebar';
import type { SessionSummary } from '../src/shared/session';

const projects = [
  { path: '/work/alpha', name: 'alpha', initial: 'A' },
  { path: '/work/beta', name: 'beta', initial: 'B' },
];

describe('Draft Session state', () => {
  it('opens one Draft at a time and keeps an existing Draft', () => {
    const first = openDraft(null);
    expect(first).toEqual(EMPTY_DRAFT);
    expect(openDraft(null)).toEqual({ directory: null, prompt: '' });

    const edited = setDraftPrompt(setDraftDirectory(first, '/work/alpha'), 'Fix the tests');
    expect(openDraft(edited)).toBe(edited);
  });

  it('holds a chosen directory in the Draft only and normalizes the path', () => {
    expect(setDraftDirectory(EMPTY_DRAFT, ' /work/new/ ')).toEqual({
      directory: '/work/new',
      prompt: '',
    });
    expect(setDraftDirectory(EMPTY_DRAFT, '/')).toEqual({ directory: '/', prompt: '' });
    expect(setDraftDirectory(EMPTY_DRAFT, '   ')).toEqual({ directory: null, prompt: '' });
    expect(setDraftDirectory(EMPTY_DRAFT, null)).toEqual({ directory: null, prompt: '' });
  });

  it('disables Send until a Project and a non-empty prompt are present', () => {
    expect(canSendDraft(EMPTY_DRAFT)).toBe(false);
    expect(canSendDraft(setDraftDirectory(EMPTY_DRAFT, '/work/alpha'))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, 'Fix it'))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, '   \n\t '))).toBe(false);
    expect(canSendDraft(setDraftPrompt(EMPTY_DRAFT, '\n  \t'))).toBe(false);

    const ready = setDraftPrompt(setDraftDirectory(EMPTY_DRAFT, '/work/new'), 'Fix it');
    expect(canSendDraft(ready)).toBe(true);
  });

  it('treats whitespace-only prompts as empty for Send', () => {
    const draft = setDraftPrompt(setDraftDirectory(EMPTY_DRAFT, '/work/alpha'), '   \n  ');
    expect(canSendDraft(draft)).toBe(false);
  });

  it('requires confirmation before discarding a non-empty Draft only', () => {
    expect(isDraftEmpty(EMPTY_DRAFT)).toBe(true);
    expect(shouldConfirmDiscard(EMPTY_DRAFT)).toBe(false);
    expect(shouldConfirmDiscard(setDraftPrompt(EMPTY_DRAFT, '   '))).toBe(false);
    expect(shouldConfirmDiscard(setDraftDirectory(EMPTY_DRAFT, '/work/alpha'))).toBe(true);
    expect(shouldConfirmDiscard(setDraftPrompt(EMPTY_DRAFT, 'work'))).toBe(true);
  });

  it('projects directory chip, quick picks and Send gating', () => {
    const draft = setDraftPrompt(setDraftDirectory(EMPTY_DRAFT, '/work/beta'), 'Add a toggle');
    const projection = projectDraft(draft, projects);

    expect(projection).toEqual({
      directory: '/work/beta',
      directoryLabel: '/work/beta',
      chosen: true,
      prompt: 'Add a toggle',
      canSend: true,
      confirmOnDiscard: true,
      quickPicks: [
        { path: '/work/alpha', name: 'alpha', initial: 'A', selected: false },
        { path: '/work/beta', name: 'beta', initial: 'B', selected: true },
      ],
    });
  });

  it('projects a brand-new Project without adding it to quick picks', () => {
    const draft = setDraftDirectory(EMPTY_DRAFT, '/work/brand-new');
    const projection = projectDraft(draft, projects);

    expect(projection.directory).toBe('/work/brand-new');
    expect(projection.chosen).toBe(true);
    expect(projection.canSend).toBe(false);
    expect(projection.quickPicks.map((pick) => pick.path)).toEqual(['/work/alpha', '/work/beta']);
    expect(projection.quickPicks.every((pick) => !pick.selected)).toBe(true);
  });

  it('labels an unchosen directory chip', () => {
    const projection = projectDraft(EMPTY_DRAFT, projects);
    expect(projection.directory).toBeNull();
    expect(projection.directoryLabel).toBe('No Project selected');
    expect(projection.chosen).toBe(false);
    expect(projection.confirmOnDiscard).toBe(false);
  });
});

describe('Draft Session default Project preselection', () => {
  const sidebarProjects = projects.map((project) => ({
    ...project,
    selected: project.path === '/work/beta',
  }));

  it('pre-fills a new Draft with the remembered visible Project', () => {
    expect(defaultDraftDirectory('/work/alpha', sidebarProjects)).toBe('/work/alpha');
    expect(defaultDraftDirectory(' /work/beta/ ', sidebarProjects)).toBe('/work/beta');
  });

  it('uses the Sidebar selected Project when no Project is remembered', () => {
    expect(defaultDraftDirectory(null, sidebarProjects)).toBe('/work/beta');
  });

  it('falls back to unselected when the remembered Project is missing or hidden', () => {
    expect(defaultDraftDirectory('/work/gone', sidebarProjects)).toBeNull();
    expect(defaultDraftDirectory('/work/archived-only', sidebarProjects)).toBeNull();
    expect(defaultDraftDirectory('   ', sidebarProjects)).toBeNull();
  });

  it('stays unselected at empty startup with no Projects', () => {
    expect(defaultDraftDirectory(null, [])).toBeNull();
    expect(defaultDraftDirectory('/work/gone', [])).toBeNull();
  });

  it('pre-fills from the Sidebar projection so typing a prompt enables Send', () => {
    const sessions: SessionSummary[] = [
      {
        id: 'a1',
        path: '/sessions/a1.jsonl',
        project: '/work/alpha',
        title: 'Alpha',
        modifiedAt: '2025-01-02T00:00:00.000Z',
        archived: false,
      },
      {
        id: 'b1',
        path: '/sessions/b1.jsonl',
        project: '/work/beta',
        title: 'Beta',
        modifiedAt: '2025-01-01T00:00:00.000Z',
        archived: false,
      },
    ];
    const projection = projectSidebar(sessions, { selectedProject: null, collapsed: false });
    const remembered = projectSidebar(sessions, {
      selectedProject: '/work/beta',
      collapsed: false,
    });

    expect(defaultDraftDirectory(null, projection.projects)).toBe('/work/alpha');
    expect(defaultDraftDirectory('/work/beta', remembered.projects)).toBe('/work/beta');
    expect(defaultDraftDirectory('/work/gone', remembered.projects)).toBeNull();

    const draft = setDraftPrompt(
      setDraftDirectory(EMPTY_DRAFT, defaultDraftDirectory('/work/beta', remembered.projects)),
      'Add a toggle',
    );
    expect(canSendDraft(draft)).toBe(true);
    expect(projectDraft(draft, remembered.projects).quickPicks[1]?.selected).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';

import {
  EMPTY_DRAFT,
  canSendDraft,
  isDraftEmpty,
  openDraft,
  projectDraft,
  setDraftDirectory,
  setDraftPrompt,
  shouldConfirmDiscard,
} from '../src/shared/draft';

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

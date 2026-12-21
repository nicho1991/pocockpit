import { describe, expect, it } from 'vitest';

import {
  RENAME_EMPTY_ERROR,
  RENAME_FAILED_ERROR,
  renameCounterLabel,
  renameProjectName,
  resolveRenameSubmission,
  validateRenameDraft,
} from '../src/renderer/rename';

describe('validateRenameDraft', () => {
  it('rejects an empty draft with the empty-name error', () => {
    expect(validateRenameDraft('')).toEqual({
      normalized: null,
      canSave: false,
      error: RENAME_EMPTY_ERROR,
    });
    expect(RENAME_EMPTY_ERROR).toBe('Name can’t be empty.');
  });

  it('rejects a whitespace-only draft with the empty-name error', () => {
    expect(validateRenameDraft('  \t\n ')).toEqual({
      normalized: null,
      canSave: false,
      error: RENAME_EMPTY_ERROR,
    });
  });

  it('normalizes a valid draft and clears the error', () => {
    expect(validateRenameDraft('  Fix\n  sidebar  ')).toEqual({
      normalized: 'Fix sidebar',
      canSave: true,
      error: null,
    });
    expect(RENAME_FAILED_ERROR).toBe('Couldn’t rename session.');
  });

  it('accepts a draft at the 60 character limit', () => {
    const draft = 'a'.repeat(60);

    expect(validateRenameDraft(draft)).toEqual({
      normalized: draft,
      canSave: true,
      error: null,
    });
  });

  it('disables saving for a draft over the 60 character limit', () => {
    expect(validateRenameDraft('a'.repeat(61)).canSave).toBe(false);
  });
});

describe('renameCounterLabel', () => {
  it('shows the draft length against the shared 60 character limit', () => {
    expect(renameCounterLabel('')).toBe('0 / 60');
    expect(renameCounterLabel('Rename me')).toBe('9 / 60');
    expect(renameCounterLabel('a'.repeat(60))).toBe('60 / 60');
  });
});

describe('resolveRenameSubmission', () => {
  it('reports invalid for an empty or whitespace-only draft', () => {
    expect(resolveRenameSubmission('', 'Old title')).toEqual({ kind: 'invalid' });
    expect(resolveRenameSubmission('   ', 'Old title')).toEqual({ kind: 'invalid' });
  });

  it('reports unchanged when the normalized draft matches the current title', () => {
    expect(resolveRenameSubmission('Old title', 'Old title')).toEqual({ kind: 'unchanged' });
    expect(resolveRenameSubmission('  Old   title  ', 'Old title')).toEqual({
      kind: 'unchanged',
    });
  });

  it('submits the normalized title when the name changes', () => {
    expect(resolveRenameSubmission('  New\n name  ', 'Old title')).toEqual({
      kind: 'submit',
      title: 'New name',
    });
  });

  it('reports invalid for an over-limit draft', () => {
    expect(resolveRenameSubmission('a'.repeat(61), 'Old title')).toEqual({ kind: 'invalid' });
  });
});

describe('renameProjectName', () => {
  it('uses the last Project path segment as the subtitle', () => {
    expect(renameProjectName('/home/user/pocockpit')).toBe('pocockpit');
    expect(renameProjectName('/home/user/pocockpit/')).toBe('pocockpit');
  });

  it('falls back to root for the filesystem root', () => {
    expect(renameProjectName('/')).toBe('root');
  });
});

import { describe, expect, it } from 'vitest';

import {
  PROJECT_NAME_MAX_LENGTH,
  UNGROUPED_PROJECT_NAME,
  checkProjectName,
  normalizeProjectName,
  projectNameLength,
} from '../src/shared/project';

describe('Project name normalization', () => {
  it('trims and collapses internal whitespace', () => {
    expect(normalizeProjectName('  Acme   Labs \n')).toBe('Acme Labs');
    expect(normalizeProjectName('Ungrouped')).toBe(UNGROUPED_PROJECT_NAME);
  });

  it('accepts duplicates, literal Ungrouped, and names up to 60 characters', () => {
    expect(normalizeProjectName('Acme')).toBe('Acme');
    expect(normalizeProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH))).toBe(
      'a'.repeat(PROJECT_NAME_MAX_LENGTH),
    );
  });

  it('rejects empty, whitespace-only and too-long names', () => {
    expect(normalizeProjectName('')).toBeNull();
    expect(normalizeProjectName('   \n\t ')).toBeNull();
    expect(normalizeProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).toBeNull();
  });
});

describe('Shared Project name checks', () => {
  it('reports empty, too-long and normalized valid checks with a shared length', () => {
    expect(checkProjectName('  Acme   Labs ')).toEqual({ status: 'valid', name: 'Acme Labs' });
    expect(checkProjectName('  ')).toEqual({ status: 'empty' });
    expect(checkProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).toEqual({
      status: 'too-long',
    });
    expect(projectNameLength('  Acme   Labs ')).toBe(9);
  });
});

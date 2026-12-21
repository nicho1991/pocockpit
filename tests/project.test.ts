import { describe, expect, it } from 'vitest';

import { normalizeOptionalProjectPath, normalizeProjectPath } from '../src/shared/project';

describe('project path normalization', () => {
  it('trims, collapses duplicate separators and strips a trailing slash', () => {
    expect(normalizeProjectPath(' /work/new// ')).toBe('/work/new');
    expect(normalizeProjectPath('/work/alpha/')).toBe('/work/alpha');
    expect(normalizeProjectPath('/')).toBe('/');
    expect(normalizeProjectPath('   ')).toBe('');
  });

  it('returns null only for absent or blank project paths', () => {
    expect(normalizeOptionalProjectPath(null)).toBeNull();
    expect(normalizeOptionalProjectPath('  ')).toBeNull();
    expect(normalizeOptionalProjectPath(' /work/beta/ ')).toBe('/work/beta');
    expect(normalizeOptionalProjectPath('/')).toBe('/');
  });
});

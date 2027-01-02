import { describe, expect, it } from 'vitest';

import {
  SKILL_PREFERENCES_SECTION_VERSION,
  defaultSkillPreferencesState,
  parseSkillPreferencesState,
} from '../src/shared/skill-preferences';

describe('parseSkillPreferencesState', () => {
  it('defaults to skills first, last 30 days and no disabled skills', () => {
    expect(SKILL_PREFERENCES_SECTION_VERSION).toBe(1);
    expect(defaultSkillPreferencesState()).toEqual({
      version: 1,
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    });
  });

  it('round-trips a valid section and ignores unknown keys', () => {
    expect(
      parseSkillPreferencesState({
        version: 1,
        order: 'commands',
        window: 'all',
        disabledSkills: ['deploy', 'grill-me'],
        futureKey: true,
      }),
    ).toEqual({
      version: 1,
      order: 'commands',
      window: 'all',
      disabledSkills: ['deploy', 'grill-me'],
    });
  });

  it('falls back per field for malformed values', () => {
    expect(
      parseSkillPreferencesState({
        version: 1,
        order: 'sideways',
        window: 'all',
        disabledSkills: [' deploy ', 'deploy', '', 7, null, 'grill-me'],
      }),
    ).toEqual({
      version: 1,
      order: 'skills',
      window: 'all',
      disabledSkills: ['deploy', 'grill-me'],
    });
    expect(parseSkillPreferencesState({ version: 1 })).toEqual({
      version: 1,
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    });
  });

  it('treats a non-array disabledSkills field as empty', () => {
    expect(parseSkillPreferencesState({ version: 1, disabledSkills: 'nope' })).toEqual({
      version: 1,
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    });
  });

  it('rejects a missing, unknown or non-object section', () => {
    expect(parseSkillPreferencesState(undefined)).toBeNull();
    expect(parseSkillPreferencesState(null)).toBeNull();
    expect(parseSkillPreferencesState([])).toBeNull();
    expect(parseSkillPreferencesState('skills')).toBeNull();
    expect(parseSkillPreferencesState({ order: 'skills' })).toBeNull();
    expect(parseSkillPreferencesState({ version: 2, order: 'skills' })).toBeNull();
  });
});

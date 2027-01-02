import { isRecord } from './record';
import { defaultSkillPreferences, normalizeSkillPreferences } from './skills';
import type { SkillPreferences } from './skills';

export const SKILL_PREFERENCES_SECTION_VERSION = 1;

export interface SkillPreferencesState extends SkillPreferences {
  readonly version: typeof SKILL_PREFERENCES_SECTION_VERSION;
}

export function defaultSkillPreferencesState(): SkillPreferencesState {
  return { version: SKILL_PREFERENCES_SECTION_VERSION, ...defaultSkillPreferences() };
}

export function parseSkillPreferencesState(value: unknown): SkillPreferencesState | null {
  if (!isRecord(value) || value['version'] !== SKILL_PREFERENCES_SECTION_VERSION) {
    return null;
  }
  const preferences = normalizeSkillPreferences(value);
  return {
    version: SKILL_PREFERENCES_SECTION_VERSION,
    order: preferences.order,
    window: preferences.window,
    disabledSkills: preferences.disabledSkills,
  };
}

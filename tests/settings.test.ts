import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  settingsSectionFor,
} from '../src/shared/settings';

describe('Settings section model', () => {
  it('lists General, Appearance and Skills in order with stable ids', () => {
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual([
      'general',
      'appearance',
      'skills',
    ]);
    expect(SETTINGS_SECTIONS.map((section) => section.label)).toEqual([
      'General',
      'Appearance',
      'Skills',
    ]);
  });

  it('defaults to General', () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe('general');
    expect(settingsSectionFor(DEFAULT_SETTINGS_SECTION).label).toBe('General');
  });

  it('keeps the placeholder copy and reserves the Skills slot', () => {
    const placeholder = 'Nothing here yet. This is a placeholder for future settings content.';
    expect(settingsSectionFor('general').body).toBe(placeholder);
    expect(settingsSectionFor('appearance').body).toBe(placeholder);
    expect(settingsSectionFor('skills').body).toBe('A Skills section would live here later.');
    for (const section of SETTINGS_SECTIONS) {
      expect(section.body.toLowerCase()).not.toContain('prototype');
    }
  });
});

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS_TAB,
  SETTINGS_CLOSE_LABEL,
  SETTINGS_SUBTITLE,
  SETTINGS_TABS,
  SETTINGS_TITLE,
  settingsTabFor,
} from '../src/shared/settings';

describe('Settings page model', () => {
  it('lists General, Appearance and Skills tabs in order with stable ids', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).toEqual(['general', 'appearance', 'skills']);
    expect(SETTINGS_TABS.map((tab) => tab.label)).toEqual(['General', 'Appearance', 'Skills']);
    expect(SETTINGS_TABS.map((tab) => tab.id)).not.toContain('footprint');
  });

  it('uses the settled page copy', () => {
    expect(SETTINGS_TITLE).toBe('Settings');
    expect(SETTINGS_SUBTITLE).toBe('App preferences and what Pocockpit leaves on your computer');
    expect(SETTINGS_CLOSE_LABEL).toBe('Close');
  });

  it('defaults to General', () => {
    expect(DEFAULT_SETTINGS_TAB).toBe('general');
    expect(settingsTabFor(DEFAULT_SETTINGS_TAB).label).toBe('General');
  });

  it('keeps the placeholder copy and reserves the Skills slot', () => {
    const placeholder = 'Nothing here yet. This is a placeholder for future settings content.';
    expect(settingsTabFor('general').body).toBe(placeholder);
    expect(settingsTabFor('appearance').body).toBe(placeholder);
    expect(settingsTabFor('skills').body).toBe('A Skills section would live here later.');
    for (const tab of SETTINGS_TABS) {
      expect(tab.body.toLowerCase()).not.toContain('prototype');
    }
  });

  it('throws for an unknown tab id', () => {
    expect(() => settingsTabFor('footprint' as never)).toThrow('Unknown Settings tab: footprint');
  });
});

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS_TAB,
  SETTINGS_CLOSE_LABEL,
  SETTINGS_SUBTITLE,
  SETTINGS_TABS,
  SETTINGS_TITLE,
  initialSettingsUiState,
  isSettingsTabId,
  settingsReduce,
  settingsTabFor,
} from '../src/shared/settings';

describe('Settings page model', () => {
  it('lists General, Appearance, Skills and Footprint tabs in order with stable ids', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).toEqual([
      'general',
      'appearance',
      'skills',
      'footprint',
    ]);
    expect(SETTINGS_TABS.map((tab) => tab.label)).toEqual([
      'General',
      'Appearance',
      'Skills',
      'Footprint',
    ]);
    expect(isSettingsTabId('general')).toBe(true);
    expect(isSettingsTabId('footprint')).toBe(true);
    expect(isSettingsTabId('bogus')).toBe(false);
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

  it('keeps the placeholder copy for General and Appearance and leaves Skills for its own page', () => {
    const placeholder = 'Nothing here yet. This is a placeholder for future settings content.';
    expect(settingsTabFor('general').body).toBe(placeholder);
    expect(settingsTabFor('appearance').body).toBe(placeholder);
    expect(settingsTabFor('skills').body).toBe('');
    expect(SETTINGS_TABS.some((tab) => tab.body.includes('would live here later'))).toBe(false);
    for (const tab of SETTINGS_TABS) {
      expect(tab.body.toLowerCase()).not.toContain('prototype');
    }
  });

  it('owns the active Settings tab independently of Footprint', () => {
    const initial = initialSettingsUiState();
    expect(initial).toEqual({ activeTab: 'general' });
    const skills = settingsReduce(initial, { type: 'select-tab', tab: 'skills' });
    expect(skills).toEqual({ activeTab: 'skills' });
    expect(settingsReduce(skills, { type: 'select-tab', tab: 'skills' })).toBe(skills);
    expect(settingsReduce(skills, { type: 'select-tab', tab: 'bogus' as never })).toBe(skills);
    const footprint = settingsReduce(skills, { type: 'select-tab', tab: 'footprint' });
    expect(footprint).toEqual({ activeTab: 'footprint' });
  });

  it('reserves the Footprint tab body for the Footprint page and throws for unknown ids', () => {
    expect(settingsTabFor('footprint')).toMatchObject({ id: 'footprint', label: 'Footprint' });
    expect(settingsTabFor('footprint').body).toBe('');
    expect(() => settingsTabFor('bogus' as never)).toThrow('Unknown Settings tab: bogus');
  });
});

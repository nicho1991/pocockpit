import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS_TAB,
  SETTINGS_CLOSE_LABEL,
  SETTINGS_SUBTITLE,
  SETTINGS_TABS,
  SETTINGS_TITLE,
  isSettingsTabId,
  settingsTabFor,
} from '../src/shared/settings';

describe('Settings page model', () => {
  it('lists General, Appearance, Skills, Speech-to-Text and Footprint tabs in order with stable ids', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).toEqual([
      'general',
      'appearance',
      'skills',
      'speech',
      'footprint',
    ]);
    expect(SETTINGS_TABS.map((tab) => tab.label)).toEqual([
      'General',
      'Appearance',
      'Skills',
      'Speech-to-Text',
      'Footprint',
    ]);
    expect(isSettingsTabId('general')).toBe(true);
    expect(isSettingsTabId('speech')).toBe(true);
    expect(isSettingsTabId('speech-to-text')).toBe(false);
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

  it('keeps the placeholder copy and reserves the Skills slot', () => {
    const placeholder = 'Nothing here yet. This is a placeholder for future settings content.';
    expect(settingsTabFor('general').body).toBe(placeholder);
    expect(settingsTabFor('appearance').body).toBe(placeholder);
    expect(settingsTabFor('skills').body).toBe('A Skills section would live here later.');
    for (const tab of SETTINGS_TABS) {
      expect(tab.body.toLowerCase()).not.toContain('prototype');
    }
  });

  it('reserves the Speech-to-Text and Footprint tab bodies for their pages and throws for unknown ids', () => {
    expect(settingsTabFor('speech')).toMatchObject({ id: 'speech', label: 'Speech-to-Text' });
    expect(settingsTabFor('speech').body).toBe('');
    expect(settingsTabFor('footprint')).toMatchObject({ id: 'footprint', label: 'Footprint' });
    expect(settingsTabFor('footprint').body).toBe('');
    expect(() => settingsTabFor('bogus' as never)).toThrow('Unknown Settings tab: bogus');
  });
});

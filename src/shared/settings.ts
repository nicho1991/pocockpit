interface SettingsSectionShape {
  readonly id: string;
  readonly label: string;
  readonly body: string;
}

const PLACEHOLDER_BODY = 'Nothing here yet. This is a placeholder for future settings content.';

export const SETTINGS_SECTIONS = [
  { id: 'general', label: 'General', body: PLACEHOLDER_BODY },
  { id: 'appearance', label: 'Appearance', body: PLACEHOLDER_BODY },
  { id: 'skills', label: 'Skills', body: 'A Skills section would live here later.' },
] as const satisfies readonly SettingsSectionShape[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'general';

export function settingsSectionFor(id: SettingsSectionId) {
  const section = SETTINGS_SECTIONS.find((entry) => entry.id === id);
  if (section === undefined) {
    throw new Error(`Unknown Settings section: ${id}`);
  }
  return section;
}

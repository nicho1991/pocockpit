interface SettingsTabShape {
  readonly id: string;
  readonly label: string;
  readonly body: string;
}

export const SETTINGS_TITLE = 'Settings';

export const SETTINGS_SUBTITLE = 'App preferences and what Pocockpit leaves on your computer';

export const SETTINGS_CLOSE_LABEL = 'Close';

const PLACEHOLDER_BODY = 'Nothing here yet. This is a placeholder for future settings content.';

export const SETTINGS_TABS = [
  { id: 'general', label: 'General', body: PLACEHOLDER_BODY },
  { id: 'appearance', label: 'Appearance', body: PLACEHOLDER_BODY },
  { id: 'skills', label: 'Skills', body: '' },
  { id: 'footprint', label: 'Footprint', body: '' },
] as const satisfies readonly SettingsTabShape[];

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

export const DEFAULT_SETTINGS_TAB: SettingsTabId = 'general';

export function isSettingsTabId(value: unknown): value is SettingsTabId {
  return SETTINGS_TABS.some((tab) => tab.id === value);
}

export function settingsTabFor(id: SettingsTabId) {
  const tab = SETTINGS_TABS.find((entry) => entry.id === id);
  if (tab === undefined) {
    throw new Error(`Unknown Settings tab: ${id}`);
  }
  return tab;
}

export interface SettingsUiState {
  readonly activeTab: SettingsTabId;
}

export interface SettingsSelectTabAction {
  readonly type: 'select-tab';
  readonly tab: SettingsTabId;
}

export type SettingsUiAction = SettingsSelectTabAction;

export function initialSettingsUiState(): SettingsUiState {
  return { activeTab: DEFAULT_SETTINGS_TAB };
}

export function settingsReduce(state: SettingsUiState, action: SettingsUiAction): SettingsUiState {
  if (!isSettingsTabId(action.tab) || state.activeTab === action.tab) {
    return state;
  }
  return { activeTab: action.tab };
}

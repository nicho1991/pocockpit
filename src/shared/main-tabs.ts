import type { Artifact } from './artifact';

export const MAIN_TABS = ['terminal', 'artifacts', 'sandboxes', 'notes'] as const;

export type MainTab = (typeof MAIN_TABS)[number];

export interface MainTabState {
  readonly activeTab: MainTab;
  readonly artifactCount: number;
  readonly sandboxCount: number;
}

export interface MainTabVisibilityInput {
  readonly draftOpen: boolean;
  readonly focusedSessionId: string | null;
  readonly projectSelected: boolean;
}

export interface MainTabVisibility {
  readonly visible: boolean;
  readonly artifactsEnabled: boolean;
  readonly notesEnabled: boolean;
}

export function mainTabState(
  activeTab: MainTab,
  artifacts: readonly Artifact[],
  sandboxCount = 0,
): MainTabState {
  return { activeTab, artifactCount: artifacts.length, sandboxCount };
}

export function mainTabVisibility(input: MainTabVisibilityInput): MainTabVisibility {
  if (input.draftOpen) {
    return { visible: false, artifactsEnabled: false, notesEnabled: false };
  }
  return {
    visible: true,
    artifactsEnabled: input.focusedSessionId !== null,
    notesEnabled: input.projectSelected,
  };
}

export function resolveMainTab(
  activeTab: MainTab,
  artifactsEnabled: boolean,
  notesEnabled: boolean,
): MainTab {
  if (activeTab === 'artifacts' && !artifactsEnabled) {
    return 'terminal';
  }
  if (activeTab === 'notes' && !notesEnabled) {
    return 'terminal';
  }
  return activeTab;
}

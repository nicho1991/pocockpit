import type { Artifact } from './artifact';

export const MAIN_TABS = ['terminal', 'artifacts', 'sandboxes'] as const;

export type MainTab = (typeof MAIN_TABS)[number];

export interface MainTabState {
  readonly activeTab: MainTab;
  readonly artifactCount: number;
  readonly sandboxCount: number;
}

export interface MainTabVisibilityInput {
  readonly draftOpen: boolean;
  readonly focusedSessionId: string | null;
}

export interface MainTabVisibility {
  readonly visible: boolean;
  readonly artifactsEnabled: boolean;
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
    return { visible: false, artifactsEnabled: false };
  }
  return { visible: true, artifactsEnabled: input.focusedSessionId !== null };
}

export function resolveMainTab(activeTab: MainTab, artifactsEnabled: boolean): MainTab {
  if (activeTab === 'artifacts' && !artifactsEnabled) {
    return 'terminal';
  }
  return activeTab;
}

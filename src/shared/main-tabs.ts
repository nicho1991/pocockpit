import type { Artifact } from './artifact';

export type MainTab = 'terminal' | 'artifacts';

export interface MainTabState {
  readonly activeTab: MainTab;
  readonly artifactCount: number;
}

export function mainTabState(activeTab: MainTab, artifacts: readonly Artifact[]): MainTabState {
  return { activeTab, artifactCount: artifacts.length };
}

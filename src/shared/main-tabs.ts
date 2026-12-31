import type { Artifact } from './artifact';

export const MAIN_TABS = ['terminal', 'artifacts', 'questions', 'sandboxes', 'notes'] as const;

export type MainTab = (typeof MAIN_TABS)[number];

export interface MainTabState {
  readonly activeTab: MainTab;
  readonly artifactCount: number;
  readonly sandboxCount: number;
  readonly questionnaireCount: number;
  readonly questionnairePending: boolean;
}

export interface MainTabVisibilityInput {
  readonly draftOpen: boolean;
  readonly focusedSessionId: string | null;
  readonly projectSelected: boolean;
}

export interface MainTabVisibility {
  readonly visible: boolean;
  readonly artifactsEnabled: boolean;
  readonly questionsEnabled: boolean;
  readonly notesEnabled: boolean;
}

export function mainTabState(
  activeTab: MainTab,
  artifacts: readonly Artifact[],
  sandboxCount = 0,
  questionnaireCount = 0,
  questionnairePending = false,
): MainTabState {
  return {
    activeTab,
    artifactCount: artifacts.length,
    sandboxCount,
    questionnaireCount,
    questionnairePending,
  };
}

export function mainTabVisibility(input: MainTabVisibilityInput): MainTabVisibility {
  if (input.draftOpen) {
    return {
      visible: false,
      artifactsEnabled: false,
      questionsEnabled: false,
      notesEnabled: false,
    };
  }
  const enabled = input.focusedSessionId !== null;
  return {
    visible: true,
    artifactsEnabled: enabled,
    questionsEnabled: enabled,
    notesEnabled: input.projectSelected,
  };
}

export function resolveMainTab(
  activeTab: MainTab,
  artifactsEnabled: boolean,
  questionsEnabled: boolean = artifactsEnabled,
  notesEnabled: boolean = artifactsEnabled,
): MainTab {
  if (activeTab === 'artifacts' && !artifactsEnabled) {
    return 'terminal';
  }
  if (activeTab === 'questions' && !questionsEnabled) {
    return 'terminal';
  }
  if (activeTab === 'notes' && !notesEnabled) {
    return 'terminal';
  }
  return activeTab;
}

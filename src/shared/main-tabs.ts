import type { Artifact } from './artifact';

export const MAIN_TABS = [
  'project',
  'conversation',
  'questions',
  'artifacts',
  'sandboxes',
  'terminal',
] as const;

export const PROJECT_SESSION_TABS = MAIN_TABS;

export const UNGROUPED_SESSION_TABS = [
  'conversation',
  'questions',
  'artifacts',
  'sandboxes',
  'terminal',
] as const;

export type MainTab = (typeof MAIN_TABS)[number];

export type MainPaneMode =
  'settings' | 'new-project' | 'project-overview' | 'draft' | 'archive' | 'session' | 'idle';

export interface MainPaneStateInput {
  readonly settingsOpen: boolean;
  readonly newProjectOpen: boolean;
  readonly draftOpen: boolean;
  readonly archiveOpen: boolean;
  readonly selectedProjectId: string | null;
  readonly focusedSessionId: string | null;
}

export interface MainTabState {
  readonly activeTab: MainTab;
  readonly artifactCount: number;
  readonly sandboxCount: number;
  readonly questionnaireCount: number;
  readonly questionnairePending: boolean;
}

export interface MainTabVisibilityInput {
  readonly settingsOpen?: boolean;
  readonly draftOpen: boolean;
  readonly focusedSessionId: string | null;
  readonly focusedSessionInProject?: boolean;
  readonly focusedProjectId?: string | null;
  readonly archiveOpen?: boolean;
  readonly newProjectOpen?: boolean;
  readonly projectOverviewOpen?: boolean;
}

export interface MainTabVisibility {
  readonly visible: boolean;
  readonly tabs: readonly MainTab[];
  readonly defaultTab: MainTab;
  readonly projectEnabled: boolean;
  readonly artifactsEnabled: boolean;
  readonly questionsEnabled: boolean;
}

export function effectiveFocusedSessionId(
  focusedSessionId: string | null,
  projectOverviewId: string | null,
): string | null {
  return projectOverviewId === null ? focusedSessionId : null;
}

interface MainTabFocusChangeInput {
  readonly activeTab: MainTab;
  readonly focusChanged: boolean;
  readonly firstCatalog: boolean;
  readonly pendingTab: MainTab | null;
  readonly initialTab: MainTab;
}

export function mainTabForFocusChange(input: MainTabFocusChangeInput): MainTab {
  if (!input.focusChanged) {
    return input.activeTab;
  }
  if (input.pendingTab !== null) {
    return input.pendingTab;
  }
  return input.firstCatalog ? input.initialTab : 'conversation';
}

export function mainPaneMode(input: MainPaneStateInput): MainPaneMode {
  if (input.settingsOpen) {
    return 'settings';
  }
  if (input.newProjectOpen) {
    return 'new-project';
  }
  if (input.draftOpen) {
    return 'draft';
  }
  if (input.archiveOpen) {
    return 'archive';
  }
  if (input.selectedProjectId !== null && input.focusedSessionId === null) {
    return 'project-overview';
  }
  return input.focusedSessionId !== null ? 'session' : 'idle';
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

function hiddenTabs(): MainTabVisibility {
  return {
    visible: false,
    tabs: [],
    defaultTab: 'conversation',
    projectEnabled: false,
    artifactsEnabled: false,
    questionsEnabled: false,
  };
}

export function mainTabVisibility(input: MainTabVisibilityInput): MainTabVisibility {
  if (input.settingsOpen === true || input.newProjectOpen === true || input.draftOpen) {
    return hiddenTabs();
  }
  if (input.projectOverviewOpen === true) {
    return hiddenTabs();
  }
  if (input.archiveOpen === true) {
    return {
      visible: true,
      tabs: UNGROUPED_SESSION_TABS,
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    };
  }
  const focused = input.focusedSessionId !== null;
  const projectEnabled =
    focused &&
    (input.focusedSessionInProject === true ||
      (typeof input.focusedProjectId === 'string' && input.focusedProjectId.length > 0));
  return {
    visible: true,
    tabs: projectEnabled ? PROJECT_SESSION_TABS : UNGROUPED_SESSION_TABS,
    defaultTab: 'conversation',
    projectEnabled,
    artifactsEnabled: focused,
    questionsEnabled: focused,
  };
}

export function resolveMainTab(
  activeTab: MainTab,
  artifactsEnabled: boolean,
  questionsEnabled: boolean = artifactsEnabled,
  projectEnabled = false,
): MainTab {
  if (activeTab === 'project' && !projectEnabled) {
    return 'conversation';
  }
  if (activeTab === 'artifacts' && !artifactsEnabled) {
    return 'conversation';
  }
  if (activeTab === 'questions' && !questionsEnabled) {
    return 'conversation';
  }
  return activeTab;
}

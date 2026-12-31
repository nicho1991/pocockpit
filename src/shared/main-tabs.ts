import type { Artifact } from './artifact';

export const MAIN_TABS = ['project', 'terminal', 'questions', 'artifacts', 'sandboxes'] as const;

export const PROJECT_SESSION_TABS = MAIN_TABS;

export const UNGROUPED_SESSION_TABS = ['terminal', 'questions', 'artifacts', 'sandboxes'] as const;

// `notes` stays in the union only so the not-yet-rewritten renderer (#135) compiles.
// The Notes tab is retired: it is absent from MAIN_TABS and always falls back to Terminal.
export type MainTab = (typeof MAIN_TABS)[number] | 'notes';

export type MainPaneMode =
  'new-project' | 'project-overview' | 'draft' | 'archive' | 'session' | 'idle';

export interface MainPaneStateInput {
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
  readonly draftOpen: boolean;
  readonly focusedSessionId: string | null;
  readonly projectSelected?: boolean;
  readonly focusedSessionInProject?: boolean;
  readonly focusedProjectId?: string | null;
  readonly archiveOpen?: boolean;
  readonly newProjectOpen?: boolean;
  readonly projectOverviewOpen?: boolean;
  readonly selectedProjectId?: string | null;
}

export interface MainTabVisibility {
  readonly visible: boolean;
  readonly tabs: readonly MainTab[];
  readonly defaultTab: MainTab;
  readonly projectEnabled: boolean;
  readonly artifactsEnabled: boolean;
  readonly questionsEnabled: boolean;
  /** Retired Notes tab; present only so the pre-#135 renderer compiles. */
  readonly notesEnabled?: boolean;
}

export function mainPaneMode(input: MainPaneStateInput): MainPaneMode {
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
    defaultTab: 'terminal',
    projectEnabled: false,
    artifactsEnabled: false,
    questionsEnabled: false,
  };
}

export function mainTabVisibility(input: MainTabVisibilityInput): MainTabVisibility {
  if (input.newProjectOpen === true || input.draftOpen) {
    return hiddenTabs();
  }
  const overviewOpen =
    input.projectOverviewOpen === true ||
    (input.projectOverviewOpen === undefined &&
      input.selectedProjectId !== undefined &&
      mainPaneMode({
        newProjectOpen: false,
        draftOpen: false,
        archiveOpen: input.archiveOpen === true,
        selectedProjectId: input.selectedProjectId,
        focusedSessionId: input.focusedSessionId,
      }) === 'project-overview');
  if (overviewOpen) {
    return hiddenTabs();
  }
  if (input.archiveOpen === true) {
    return {
      visible: true,
      tabs: UNGROUPED_SESSION_TABS,
      defaultTab: 'terminal',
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
    defaultTab: projectEnabled ? 'project' : 'terminal',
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
  if (activeTab === 'notes') {
    return 'terminal';
  }
  if (activeTab === 'project' && !projectEnabled) {
    return 'terminal';
  }
  if (activeTab === 'artifacts' && !artifactsEnabled) {
    return 'terminal';
  }
  if (activeTab === 'questions' && !questionsEnabled) {
    return 'terminal';
  }
  return activeTab;
}

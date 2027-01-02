import { describe, expect, it } from 'vitest';

import {
  MAIN_TABS,
  PROJECT_SESSION_TABS,
  UNGROUPED_SESSION_TABS,
  effectiveFocusedSessionId,
  mainPaneMode,
  mainTabForFocusChange,
  mainTabState,
  mainTabVisibility,
  resolveMainTab,
} from '../src/shared/main-tabs';
import type { Artifact } from '../src/shared/artifact';

const ARTIFACT: Artifact = {
  kind: 'link',
  title: 'Checkout flow prototype',
  ref: 'http://localhost:5173/checkout',
};

describe('MAIN_TABS', () => {
  it('orders Project | Conversation | Questions | Artifacts | Sandboxes | Terminal with no Notes tab', () => {
    expect(MAIN_TABS).toEqual([
      'project',
      'conversation',
      'questions',
      'artifacts',
      'sandboxes',
      'terminal',
    ]);
    expect(PROJECT_SESSION_TABS).toEqual(MAIN_TABS);
    expect(UNGROUPED_SESSION_TABS).toEqual([
      'conversation',
      'questions',
      'artifacts',
      'sandboxes',
      'terminal',
    ]);
    expect(MAIN_TABS).not.toContain('notes');
    expect(MAIN_TABS[MAIN_TABS.length - 1]).toBe('terminal');
    expect(UNGROUPED_SESSION_TABS[UNGROUPED_SESSION_TABS.length - 1]).toBe('terminal');
  });
});

describe('mainTabState', () => {
  it('keeps Conversation active by default with zero Artifacts and reports count 0', () => {
    expect(mainTabState('conversation', [])).toEqual({
      activeTab: 'conversation',
      artifactCount: 0,
      sandboxCount: 0,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });

  it('keeps a selected Project, Terminal or Artifacts tab active when empty', () => {
    expect(mainTabState('project', [])).toMatchObject({ activeTab: 'project', artifactCount: 0 });
    expect(mainTabState('terminal', [])).toMatchObject({ activeTab: 'terminal', artifactCount: 0 });
    expect(mainTabState('artifacts', [])).toEqual({
      activeTab: 'artifacts',
      artifactCount: 0,
      sandboxCount: 0,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });

  it('reports the Artifact count for a populated Session', () => {
    expect(mainTabState('terminal', [ARTIFACT, ARTIFACT], 3)).toEqual({
      activeTab: 'terminal',
      artifactCount: 2,
      sandboxCount: 3,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });

  it('keeps the Sandboxes tab active with the total Sandbox count', () => {
    expect(mainTabState('sandboxes', [], 4)).toEqual({
      activeTab: 'sandboxes',
      artifactCount: 0,
      sandboxCount: 4,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });

  it('reports the Questionnaire count and pending flag', () => {
    expect(mainTabState('questions', [], 1, 3, true)).toEqual({
      activeTab: 'questions',
      artifactCount: 0,
      sandboxCount: 1,
      questionnaireCount: 3,
      questionnairePending: true,
    });
  });
});

describe('mainTabVisibility', () => {
  it('hides the tab bar during a Draft Session and defaults back to Conversation', () => {
    expect(
      mainTabVisibility({
        draftOpen: true,
        focusedSessionId: 's1',
        focusedSessionInProject: true,
      }),
    ).toEqual({
      visible: false,
      tabs: [],
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('hides the tab bar while New Project is open everywhere', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        newProjectOpen: true,
        focusedSessionId: 's1',
        focusedSessionInProject: true,
      }),
    ).toEqual({
      visible: false,
      tabs: [],
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('shows Project | Conversation | Questions | Artifacts | Sandboxes | Terminal and defaults to Conversation for a Project Session', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        focusedSessionId: 's1',
        focusedSessionInProject: true,
      }),
    ).toEqual({
      visible: true,
      tabs: PROJECT_SESSION_TABS,
      defaultTab: 'conversation',
      projectEnabled: true,
      artifactsEnabled: true,
      questionsEnabled: true,
    });
  });

  it('accepts a focused Project id as project membership', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        focusedSessionId: 's1',
        focusedProjectId: 'p_alpha',
      }),
    ).toMatchObject({
      projectEnabled: true,
      defaultTab: 'conversation',
      tabs: PROJECT_SESSION_TABS,
    });
  });

  it('shows no Project tab for an Ungrouped Session and defaults to Conversation', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        focusedSessionId: 's1',
        focusedSessionInProject: false,
      }),
    ).toEqual({
      visible: true,
      tabs: UNGROUPED_SESSION_TABS,
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: true,
      questionsEnabled: true,
    });
  });

  it('hides the tab bar while Settings is open, above every other mode', () => {
    expect(
      mainTabVisibility({
        settingsOpen: true,
        draftOpen: false,
        archiveOpen: true,
        focusedSessionId: 's1',
        focusedSessionInProject: true,
      }),
    ).toEqual({
      visible: false,
      tabs: [],
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('keeps the fixed disabled tab bar while Archived Projects is open (no Project tab)', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        archiveOpen: true,
        focusedSessionId: 's1',
        focusedSessionInProject: true,
      }),
    ).toEqual({
      visible: true,
      tabs: UNGROUPED_SESSION_TABS,
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('hides session tabs for a rail-selected Project Overview with no focused Session', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        focusedSessionId: null,
        projectOverviewOpen: true,
      }),
    ).toEqual({
      visible: false,
      tabs: [],
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('keeps tabs visible with disabled Artifacts and Questions when nothing is focused or selected', () => {
    expect(
      mainTabVisibility({
        draftOpen: false,
        focusedSessionId: null,
      }),
    ).toEqual({
      visible: true,
      tabs: UNGROUPED_SESSION_TABS,
      defaultTab: 'conversation',
      projectEnabled: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });
});

describe('resolveMainTab', () => {
  it('falls back to Conversation when Project is active and leaving a Project Session', () => {
    expect(resolveMainTab('project', true, true, false)).toBe('conversation');
    expect(resolveMainTab('project', true, true, true)).toBe('project');
  });

  it('falls back to Conversation when Artifacts or Questions is active and disabled', () => {
    expect(resolveMainTab('artifacts', false, true, false)).toBe('conversation');
    expect(resolveMainTab('artifacts', true, true, false)).toBe('artifacts');
    expect(resolveMainTab('questions', true, false, false)).toBe('conversation');
    expect(resolveMainTab('questions', true, true, false)).toBe('questions');
    expect(resolveMainTab('questions', false, false, true)).toBe('conversation');
    expect(resolveMainTab('sandboxes', false, false, false)).toBe('sandboxes');
    expect(resolveMainTab('terminal', false, false, false)).toBe('terminal');
  });

  it('keeps Conversation and Terminal active regardless of availability flags', () => {
    expect(resolveMainTab('conversation', false, false, false)).toBe('conversation');
    expect(resolveMainTab('conversation', true, true, true)).toBe('conversation');
  });

  it('defaults Questions to the Artifacts flag and Project to disabled when omitted', () => {
    expect(resolveMainTab('questions', false)).toBe('conversation');
    expect(resolveMainTab('questions', true)).toBe('questions');
    expect(resolveMainTab('project', true)).toBe('conversation');
  });
});

describe('mainTabForFocusChange', () => {
  const base = {
    activeTab: 'project' as const,
    focusChanged: true,
    firstCatalog: false,
    pendingTab: null,
    initialTab: 'conversation' as const,
  };

  it('selects the Conversation tab when switching between Sessions', () => {
    expect(mainTabForFocusChange(base)).toBe('conversation');
  });

  it('uses the initial tab only on the first Catalog', () => {
    expect(mainTabForFocusChange({ ...base, firstCatalog: true })).toBe('conversation');
    expect(mainTabForFocusChange({ ...base, firstCatalog: true, initialTab: 'project' })).toBe(
      'project',
    );
  });

  it('keeps a deliberate tab choice when the focused Session did not change', () => {
    expect(mainTabForFocusChange({ ...base, focusChanged: false })).toBe('project');
    expect(mainTabForFocusChange({ ...base, focusChanged: false, activeTab: 'artifacts' })).toBe(
      'artifacts',
    );
  });

  it('prefers a pending tab across a Session switch', () => {
    expect(mainTabForFocusChange({ ...base, pendingTab: 'sandboxes' })).toBe('sandboxes');
  });
});

describe('effectiveFocusedSessionId', () => {
  it('treats a rail-selected Project Overview as having no focused Session', () => {
    expect(effectiveFocusedSessionId('s1', 'p_beta')).toBeNull();
    expect(effectiveFocusedSessionId(null, 'p_beta')).toBeNull();
  });

  it('keeps the focused Session when no Project Overview override is active', () => {
    expect(effectiveFocusedSessionId('s1', null)).toBe('s1');
    expect(effectiveFocusedSessionId(null, null)).toBeNull();
  });
});

describe('mainPaneMode precedence', () => {
  const base = {
    settingsOpen: false,
    newProjectOpen: false,
    draftOpen: false,
    archiveOpen: false,
    selectedProjectId: null,
    focusedSessionId: null,
  };

  it('ranks Settings above New Project, Draft, archive, Overview and focused Sessions', () => {
    expect(
      mainPaneMode({
        settingsOpen: true,
        newProjectOpen: true,
        draftOpen: true,
        archiveOpen: true,
        selectedProjectId: 'p_alpha',
        focusedSessionId: 's1',
      }),
    ).toBe('settings');
  });

  it('ranks New Project above Draft, archive, Overview and focused Sessions', () => {
    expect(
      mainPaneMode({
        settingsOpen: false,
        newProjectOpen: true,
        draftOpen: true,
        archiveOpen: true,
        selectedProjectId: 'p_alpha',
        focusedSessionId: 's1',
      }),
    ).toBe('new-project');
  });

  it('ranks Draft and archive open pages above the rail-selected Overview', () => {
    expect(mainPaneMode({ ...base, draftOpen: true, selectedProjectId: 'p_alpha' })).toBe('draft');
    expect(mainPaneMode({ ...base, archiveOpen: true, selectedProjectId: 'p_alpha' })).toBe(
      'archive',
    );
  });

  it('shows the Project Overview for a rail-selected Project with no focused Session', () => {
    expect(mainPaneMode({ ...base, selectedProjectId: 'p_alpha' })).toBe('project-overview');
  });

  it('uses the focused Session page when a Session is focused, even with a selected Project', () => {
    expect(mainPaneMode({ ...base, selectedProjectId: 'p_alpha', focusedSessionId: 's1' })).toBe(
      'session',
    );
  });

  it('falls back to idle with nothing open, selected or focused', () => {
    expect(mainPaneMode(base)).toBe('idle');
  });
});

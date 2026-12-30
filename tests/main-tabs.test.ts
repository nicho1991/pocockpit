import { describe, expect, it } from 'vitest';

import {
  MAIN_TABS,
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
  it('orders Questions between Artifacts and Sandboxes', () => {
    expect(MAIN_TABS).toEqual(['terminal', 'artifacts', 'questions', 'sandboxes']);
  });
});

describe('mainTabState', () => {
  it('keeps Terminal active by default with zero Artifacts and reports count 0', () => {
    expect(mainTabState('terminal', [])).toEqual({
      activeTab: 'terminal',
      artifactCount: 0,
      sandboxCount: 0,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });

  it('keeps a selected Artifacts tab active when the Session has zero Artifacts', () => {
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
  it('hides the tab bar during a Draft Session', () => {
    expect(mainTabVisibility({ draftOpen: true, focusedSessionId: 's1' })).toEqual({
      visible: false,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('keeps the tab bar visible with no Focused Session, disabling Artifacts and Questions', () => {
    expect(mainTabVisibility({ draftOpen: false, focusedSessionId: null })).toEqual({
      visible: true,
      artifactsEnabled: false,
      questionsEnabled: false,
    });
  });

  it('enables all tabs for a Focused Session outside a Draft', () => {
    expect(mainTabVisibility({ draftOpen: false, focusedSessionId: 's1' })).toEqual({
      visible: true,
      artifactsEnabled: true,
      questionsEnabled: true,
    });
  });
});

describe('resolveMainTab', () => {
  it('falls back to Terminal when a selected tab becomes disabled', () => {
    expect(resolveMainTab('artifacts', false)).toBe('terminal');
    expect(resolveMainTab('artifacts', true)).toBe('artifacts');
    expect(resolveMainTab('questions', true, false)).toBe('terminal');
    expect(resolveMainTab('questions', true, true)).toBe('questions');
    expect(resolveMainTab('questions', false)).toBe('terminal');
    expect(resolveMainTab('sandboxes', false)).toBe('sandboxes');
    expect(resolveMainTab('terminal', false)).toBe('terminal');
  });
});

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
  it('orders Questions between Artifacts and Sandboxes and Notes last', () => {
    expect(MAIN_TABS).toEqual(['terminal', 'artifacts', 'questions', 'sandboxes', 'notes']);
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

  it('keeps the Notes tab active for a selected Project', () => {
    expect(mainTabState('notes', [ARTIFACT], 2)).toEqual({
      activeTab: 'notes',
      artifactCount: 1,
      sandboxCount: 2,
      questionnaireCount: 0,
      questionnairePending: false,
    });
  });
});

describe('mainTabVisibility', () => {
  it('hides the tab bar including Questions and Notes during a Draft Session', () => {
    expect(
      mainTabVisibility({ draftOpen: true, focusedSessionId: 's1', projectSelected: true }),
    ).toEqual({
      visible: false,
      artifactsEnabled: false,
      questionsEnabled: false,
      notesEnabled: false,
    });
  });

  it('keeps the tab bar visible with no Focused Session, disabling Artifacts and Questions', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: null, projectSelected: false }),
    ).toEqual({
      visible: true,
      artifactsEnabled: false,
      questionsEnabled: false,
      notesEnabled: false,
    });
  });

  it('enables all tabs for a Focused Session in a selected Project outside a Draft', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: 's1', projectSelected: true }),
    ).toEqual({
      visible: true,
      artifactsEnabled: true,
      questionsEnabled: true,
      notesEnabled: true,
    });
  });

  it('hides Notes for Ungrouped while keeping Terminal, Artifacts, Questions and Sandboxes', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: 's1', projectSelected: false }),
    ).toEqual({
      visible: true,
      artifactsEnabled: true,
      questionsEnabled: true,
      notesEnabled: false,
    });
  });

  it('enables Notes for a selected Project even with no Focused Session', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: null, projectSelected: true }),
    ).toEqual({
      visible: true,
      artifactsEnabled: false,
      questionsEnabled: false,
      notesEnabled: true,
    });
  });
});

describe('resolveMainTab', () => {
  it('falls back to Terminal when a selected tab becomes disabled', () => {
    expect(resolveMainTab('artifacts', false, true, true)).toBe('terminal');
    expect(resolveMainTab('artifacts', true, true, true)).toBe('artifacts');
    expect(resolveMainTab('questions', true, false, true)).toBe('terminal');
    expect(resolveMainTab('questions', true, true, true)).toBe('questions');
    expect(resolveMainTab('questions', false, false, true)).toBe('terminal');
    expect(resolveMainTab('sandboxes', false, false, false)).toBe('sandboxes');
    expect(resolveMainTab('terminal', false, false, false)).toBe('terminal');
  });

  it('defaults Questions and Notes to the Artifacts flag when omitted', () => {
    expect(resolveMainTab('questions', false)).toBe('terminal');
    expect(resolveMainTab('questions', true)).toBe('questions');
    expect(resolveMainTab('notes', false)).toBe('terminal');
    expect(resolveMainTab('notes', true)).toBe('notes');
  });

  it('falls back to Terminal when Notes is active and Ungrouped is selected', () => {
    expect(resolveMainTab('notes', true, true, false)).toBe('terminal');
    expect(resolveMainTab('notes', true, true, true)).toBe('notes');
    expect(resolveMainTab('notes', false, true, true)).toBe('notes');
  });
});

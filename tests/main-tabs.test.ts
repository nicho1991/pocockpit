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

describe('MAIN_TABS order', () => {
  it('lists Terminal, Artifacts, Sandboxes and Notes in order', () => {
    expect(MAIN_TABS).toEqual(['terminal', 'artifacts', 'sandboxes', 'notes']);
  });
});

describe('mainTabState', () => {
  it('keeps Terminal active by default with zero Artifacts and reports count 0', () => {
    expect(mainTabState('terminal', [])).toEqual({
      activeTab: 'terminal',
      artifactCount: 0,
      sandboxCount: 0,
    });
  });

  it('keeps a selected Artifacts tab active when the Session has zero Artifacts', () => {
    expect(mainTabState('artifacts', [])).toEqual({
      activeTab: 'artifacts',
      artifactCount: 0,
      sandboxCount: 0,
    });
  });

  it('reports the Artifact count for a populated Session', () => {
    expect(mainTabState('terminal', [ARTIFACT, ARTIFACT], 3)).toEqual({
      activeTab: 'terminal',
      artifactCount: 2,
      sandboxCount: 3,
    });
  });

  it('keeps the Sandboxes tab active with the total Sandbox count', () => {
    expect(mainTabState('sandboxes', [], 4)).toEqual({
      activeTab: 'sandboxes',
      artifactCount: 0,
      sandboxCount: 4,
    });
  });

  it('keeps the Notes tab active for a selected Project', () => {
    expect(mainTabState('notes', [ARTIFACT], 2)).toEqual({
      activeTab: 'notes',
      artifactCount: 1,
      sandboxCount: 2,
    });
  });
});

describe('mainTabVisibility', () => {
  it('hides the tab bar including Notes during a Draft Session', () => {
    expect(
      mainTabVisibility({ draftOpen: true, focusedSessionId: 's1', projectSelected: true }),
    ).toEqual({
      visible: false,
      artifactsEnabled: false,
      notesEnabled: false,
    });
  });

  it('keeps the tab bar visible with no Focused Session, disabling Artifacts', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: null, projectSelected: false }),
    ).toEqual({
      visible: true,
      artifactsEnabled: false,
      notesEnabled: false,
    });
  });

  it('enables all tabs for a Focused Session in a selected Project outside a Draft', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: 's1', projectSelected: true }),
    ).toEqual({
      visible: true,
      artifactsEnabled: true,
      notesEnabled: true,
    });
  });

  it('hides Notes for Ungrouped while keeping Terminal, Artifacts and Sandboxes', () => {
    expect(
      mainTabVisibility({ draftOpen: false, focusedSessionId: 's1', projectSelected: false }),
    ).toEqual({
      visible: true,
      artifactsEnabled: true,
      notesEnabled: false,
    });
  });
});

describe('resolveMainTab', () => {
  it('falls back to Terminal when the selected Artifacts tab becomes disabled', () => {
    expect(resolveMainTab('artifacts', false, true)).toBe('terminal');
    expect(resolveMainTab('artifacts', true, true)).toBe('artifacts');
    expect(resolveMainTab('sandboxes', false, false)).toBe('sandboxes');
    expect(resolveMainTab('terminal', false, false)).toBe('terminal');
  });

  it('falls back to Terminal when Notes is active and Ungrouped is selected', () => {
    expect(resolveMainTab('notes', true, false)).toBe('terminal');
    expect(resolveMainTab('notes', true, true)).toBe('notes');
    expect(resolveMainTab('notes', false, true)).toBe('notes');
  });
});

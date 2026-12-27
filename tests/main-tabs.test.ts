import { describe, expect, it } from 'vitest';

import { mainTabState, mainTabVisibility, resolveMainTab } from '../src/shared/main-tabs';
import type { Artifact } from '../src/shared/artifact';

const ARTIFACT: Artifact = {
  kind: 'link',
  title: 'Checkout flow prototype',
  ref: 'http://localhost:5173/checkout',
};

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
});

describe('mainTabVisibility', () => {
  it('hides the tab bar during a Draft Session', () => {
    expect(mainTabVisibility({ draftOpen: true, focusedSessionId: 's1' })).toEqual({
      visible: false,
      terminalEnabled: false,
      artifactsEnabled: false,
      sandboxesEnabled: false,
    });
  });

  it('keeps the tab bar visible with no Focused Session, disabling only Artifacts', () => {
    expect(mainTabVisibility({ draftOpen: false, focusedSessionId: null })).toEqual({
      visible: true,
      terminalEnabled: true,
      artifactsEnabled: false,
      sandboxesEnabled: true,
    });
  });

  it('enables all tabs for a Focused Session outside a Draft', () => {
    expect(mainTabVisibility({ draftOpen: false, focusedSessionId: 's1' })).toEqual({
      visible: true,
      terminalEnabled: true,
      artifactsEnabled: true,
      sandboxesEnabled: true,
    });
  });

  it('falls back to Terminal when the selected Artifacts tab becomes disabled', () => {
    expect(resolveMainTab('artifacts', false)).toBe('terminal');
    expect(resolveMainTab('artifacts', true)).toBe('artifacts');
    expect(resolveMainTab('sandboxes', false)).toBe('sandboxes');
    expect(resolveMainTab('terminal', false)).toBe('terminal');
  });
});

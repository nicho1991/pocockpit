import { describe, expect, it } from 'vitest';

import { mainTabState } from '../src/shared/main-tabs';
import type { Artifact } from '../src/shared/artifact';

const ARTIFACT: Artifact = {
  kind: 'link',
  title: 'Checkout flow prototype',
  ref: 'http://localhost:5173/checkout',
};

describe('mainTabState', () => {
  it('keeps Terminal active by default with zero Artifacts and reports count 0', () => {
    expect(mainTabState('terminal', [])).toEqual({ activeTab: 'terminal', artifactCount: 0 });
  });

  it('keeps a selected Artifacts tab active when the Session has zero Artifacts', () => {
    expect(mainTabState('artifacts', [])).toEqual({ activeTab: 'artifacts', artifactCount: 0 });
  });

  it('reports the Artifact count for a populated Session', () => {
    expect(mainTabState('terminal', [ARTIFACT, ARTIFACT])).toEqual({
      activeTab: 'terminal',
      artifactCount: 2,
    });
  });
});

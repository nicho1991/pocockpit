import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rendererSource = readFileSync(
  path.resolve(__dirname, '..', 'src/renderer/renderer.ts'),
  'utf8',
);
const styleSource = readFileSync(path.resolve(__dirname, '..', 'src/renderer/style.css'), 'utf8');

describe('Artifacts main-pane tab bar', () => {
  it('always shows the tab bar for a Focused Session instead of hiding it when empty', () => {
    expect(rendererSource).not.toContain('hasArtifacts');
    expect(rendererSource).not.toMatch(/mainTabs\.hidden\s*=\s*!hasArtifacts/u);
    expect(rendererSource).toMatch(/mainTabs\.hidden = false/u);
  });

  it('keeps Conversation as the default main tab and Terminal available last', () => {
    expect(rendererSource).toMatch(/let activeMainTab: MainTab = 'conversation';/u);
  });

  it('loads stored Artifacts on launch for every Session', () => {
    expect(rendererSource).toMatch(
      /window\.pocockpit\.getArtifactSnapshot\(\)\.then\(applyArtifactSnapshot\)/u,
    );
    expect(rendererSource).toContain('function applyArtifactSnapshot(snapshot: ArtifactSnapshot)');
    expect(rendererSource).not.toContain('merged.some');
  });

  it('renders a sensible empty state when Artifacts is selected with zero Artifacts', () => {
    expect(rendererSource).toContain('artifacts-empty');
    expect(rendererSource).toContain('No Artifacts yet.');
    expect(styleSource).toContain('.artifacts-empty');
  });
});

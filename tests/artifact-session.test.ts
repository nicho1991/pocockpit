import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_CUSTOM_ENTRY_TYPE,
  readArtifactCustomEntriesInReplayOrder,
} from '../src/shared/artifact-session';
import type { Artifact } from '../src/shared/artifact';

const link: Artifact = {
  kind: 'link',
  title: 'Checkout flow prototype',
  ref: 'http://localhost:5173/checkout',
  description: 'Local prototype',
};

const image: Artifact = {
  kind: 'image',
  title: 'Hero screenshot',
  ref: '/work/alpha/shots/hero.png',
};

const report: Artifact = {
  kind: 'file',
  title: 'Reconciliation report',
  ref: '/work/alpha/reports/reconciliation-2026-12.csv',
};

function artifactCustomEntry(artifact: Artifact): unknown {
  return { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: artifact };
}

describe('readArtifactCustomEntriesInReplayOrder', () => {
  it('round-trips Artifacts through session custom entries in replay order', () => {
    const entries = [
      artifactCustomEntry(link),
      artifactCustomEntry(image),
      artifactCustomEntry(report),
    ];

    expect(readArtifactCustomEntriesInReplayOrder(entries)).toEqual([link, image, report]);
  });

  it('dedupes by ref with the last write winning, oldest publication first', () => {
    const updated: Artifact = {
      kind: 'link',
      title: 'Checkout flow prototype v2',
      ref: 'http://localhost:5173/checkout',
      description: 'Updated preview',
    };

    expect(
      readArtifactCustomEntriesInReplayOrder([
        artifactCustomEntry(link),
        artifactCustomEntry(image),
        artifactCustomEntry(updated),
      ]),
    ).toEqual([image, updated]);
  });

  it('ignores unknown custom entry types and unrelated entries without error', () => {
    const entries: unknown[] = [
      { type: 'message', message: { role: 'user', content: 'hello' } },
      { type: 'custom', customType: 'pocockpit.other-state', data: { count: 42 } },
      { type: 'custom', customType: 'pi.virtual-model-state', data: { provider: 'mock' } },
      { type: 'custom_message', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, content: 'not an entry' },
      artifactCustomEntry(image),
      { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE },
      {
        type: 'custom',
        customType: ARTIFACT_CUSTOM_ENTRY_TYPE,
        data: { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' },
      },
      {
        type: 'custom',
        customType: ARTIFACT_CUSTOM_ENTRY_TYPE,
        data: { kind: 'file', title: 'Report', ref: 'reports/report.csv' },
      },
      null,
      'custom',
    ];

    expect(readArtifactCustomEntriesInReplayOrder(entries)).toEqual([image]);
  });

  it('returns an empty list when there are no Artifact entries', () => {
    expect(readArtifactCustomEntriesInReplayOrder([])).toEqual([]);
    expect(
      readArtifactCustomEntriesInReplayOrder([
        { type: 'custom', customType: 'pocockpit.other-state' },
      ]),
    ).toEqual([]);
  });
});

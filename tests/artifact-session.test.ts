import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_CUSTOM_ENTRY_TYPE,
  createArtifactCustomEntry,
  readArtifactCustomEntries,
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

describe('createArtifactCustomEntry', () => {
  it('writes a pi session custom entry carrying the Artifact data', () => {
    expect(createArtifactCustomEntry(link)).toEqual({
      type: 'custom',
      customType: ARTIFACT_CUSTOM_ENTRY_TYPE,
      data: link,
    });
  });
});

describe('readArtifactCustomEntries', () => {
  it('round-trips Artifacts through session custom entries', () => {
    const entries = [
      createArtifactCustomEntry(link),
      createArtifactCustomEntry(image),
      createArtifactCustomEntry(report),
    ];

    expect(readArtifactCustomEntries(entries)).toEqual([report, image, link]);
  });

  it('dedupes by ref with last write winning and keeps newest first', () => {
    const updated: Artifact = {
      kind: 'link',
      title: 'Checkout flow prototype v2',
      ref: 'http://localhost:5173/checkout',
      description: 'Updated preview',
    };

    expect(
      readArtifactCustomEntries([
        createArtifactCustomEntry(link),
        createArtifactCustomEntry(image),
        createArtifactCustomEntry(updated),
      ]),
    ).toEqual([updated, image]);
  });

  it('ignores unknown custom entry types and unrelated entries without error', () => {
    const entries: unknown[] = [
      { type: 'message', message: { role: 'user', content: 'hello' } },
      { type: 'custom', customType: 'pocockpit.other-state', data: { count: 42 } },
      { type: 'custom', customType: 'pi.virtual-model-state', data: { provider: 'mock' } },
      { type: 'custom_message', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, content: 'not an entry' },
      createArtifactCustomEntry(image),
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

    expect(readArtifactCustomEntries(entries)).toEqual([image]);
  });

  it('returns an empty list when there are no Artifact entries', () => {
    expect(readArtifactCustomEntries([])).toEqual([]);
    expect(
      readArtifactCustomEntries([{ type: 'custom', customType: 'pocockpit.other-state' }]),
    ).toEqual([]);
  });
});

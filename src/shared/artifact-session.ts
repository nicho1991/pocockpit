import { parseArtifact, upsertArtifact } from './artifact';
import type { Artifact } from './artifact';

export const ARTIFACT_CUSTOM_ENTRY_TYPE = 'pocockpit.artifact';

export interface ArtifactCustomEntry {
  readonly type: 'custom';
  readonly customType: typeof ARTIFACT_CUSTOM_ENTRY_TYPE;
  readonly data: Artifact;
}

export function createArtifactCustomEntry(artifact: Artifact): ArtifactCustomEntry {
  return { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: artifact };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readArtifactCustomEntries(entries: readonly unknown[]): readonly Artifact[] {
  let artifacts: readonly Artifact[] = [];
  for (const entry of entries) {
    if (
      !isRecord(entry) ||
      entry['type'] !== 'custom' ||
      entry['customType'] !== ARTIFACT_CUSTOM_ENTRY_TYPE
    ) {
      continue;
    }
    const artifact = parseArtifact(entry['data']);
    if (artifact === null) {
      continue;
    }
    artifacts = upsertArtifact(artifacts, artifact);
  }
  return artifacts;
}

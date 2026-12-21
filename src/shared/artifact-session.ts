import { parseArtifact, upsertArtifact } from './artifact';
import type { Artifact } from './artifact';
import { isRecord } from './record';

export const ARTIFACT_CUSTOM_ENTRY_TYPE = 'pocockpit.artifact';

export function readArtifactCustomEntriesInReplayOrder(
  entries: readonly unknown[],
): readonly Artifact[] {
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
  return [...artifacts].reverse();
}

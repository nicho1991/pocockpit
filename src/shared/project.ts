export interface ProjectIdentity {
  readonly path: string;
  readonly name: string;
  readonly initial: string;
}

export function normalizeProjectPath(value: string): string {
  const collapsed = value.trim().replace(/\/+/gu, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed;
}

export function normalizeOptionalProjectPath(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const normalized = normalizeProjectPath(value);
  return normalized.length === 0 ? null : normalized;
}

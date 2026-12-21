export type ArtifactKind = 'link' | 'image' | 'file';

export const ARTIFACT_KINDS: readonly ArtifactKind[] = ['link', 'image', 'file'];

export interface Artifact {
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly ref: string;
  readonly description?: string;
}

export type BuildArtifactResult =
  | { readonly ok: true; readonly artifact: Artifact }
  | { readonly ok: false; readonly error: string };

const URL_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//u;

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return value === 'link' || value === 'image' || value === 'file';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeAbsolutePath(value: string): string {
  const segments: string[] = [];
  for (const segment of value.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join('/')}`;
}

function buildRef(
  kind: ArtifactKind,
  ref: string,
  projectRoot: string,
): { readonly ok: true; readonly ref: string } | { readonly ok: false; readonly error: string } {
  if (kind === 'link') {
    if (!isHttpUrl(ref)) {
      return { ok: false, error: 'Link artifacts need an http(s) URL.' };
    }
    return { ok: true, ref: new URL(ref).href };
  }
  if (ref.includes('\u0000')) {
    return {
      ok: false,
      error:
        'Image and file artifacts need a filesystem path (absolute or relative to the Project root).',
    };
  }
  if (URL_SCHEME_PATTERN.test(ref)) {
    return { ok: false, error: 'Image and file artifacts need a filesystem path, not a URL.' };
  }
  if (ref.startsWith('/')) {
    return { ok: true, ref: normalizeAbsolutePath(ref) };
  }
  const root = projectRoot.trim();
  if (root.length === 0 || !root.startsWith('/')) {
    return {
      ok: false,
      error:
        'Image and file artifacts need a filesystem path (absolute or relative to the Project root).',
    };
  }
  return { ok: true, ref: normalizeAbsolutePath(`${root}/${ref}`) };
}

export function buildArtifact(raw: unknown, projectRoot: string): BuildArtifactResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Artifact details must be an object.' };
  }
  const kind = raw['kind'];
  if (!isArtifactKind(kind)) {
    return {
      ok: false,
      error: `Unsupported artifact kind "${String(kind)}"; expected link, image, or file.`,
    };
  }
  const rawTitle = raw['title'];
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (title.length === 0) {
    return { ok: false, error: 'Artifact title must be a non-empty string.' };
  }
  const rawRef = raw['ref'];
  if (typeof rawRef !== 'string' || rawRef.trim().length === 0) {
    return { ok: false, error: 'Artifact ref must be a non-empty string.' };
  }
  const rawDescription = raw['description'];
  if (rawDescription !== undefined && typeof rawDescription !== 'string') {
    return { ok: false, error: 'Artifact description must be a string when provided.' };
  }
  const ref = buildRef(kind, rawRef.trim(), projectRoot);
  if (!ref.ok) {
    return ref;
  }
  const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';
  return {
    ok: true,
    artifact: {
      kind,
      title,
      ref: ref.ref,
      ...(description.length > 0 ? { description } : {}),
    },
  };
}

export function isArtifactRef(kind: ArtifactKind, value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (kind === 'link') {
    return isHttpUrl(value);
  }
  return value.startsWith('/') && !value.includes('\u0000');
}

export function parseArtifact(value: unknown): Artifact | null {
  if (!isRecord(value)) {
    return null;
  }
  const kind = value['kind'];
  const title = value['title'];
  const ref = value['ref'];
  const description = value['description'];
  if (!isArtifactKind(kind) || typeof title !== 'string' || title.trim().length === 0) {
    return null;
  }
  if (!isArtifactRef(kind, ref)) {
    return null;
  }
  if (description !== undefined && (typeof description !== 'string' || description.length === 0)) {
    return null;
  }
  return { kind, title, ref, ...(description !== undefined ? { description } : {}) };
}

export function upsertArtifact(
  artifacts: readonly Artifact[],
  artifact: Artifact,
): readonly Artifact[] {
  return [artifact, ...artifacts.filter((entry) => entry.ref !== artifact.ref)];
}

import { isRecord } from './record';

export const ARTIFACT_KINDS = ['link', 'image', 'file'] as const;

export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export interface Artifact {
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly ref: string;
  readonly description?: string;
}

export type BuildArtifactResult =
  | { readonly ok: true; readonly artifact: Artifact }
  | { readonly ok: false; readonly error: string };

const URL_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;
const DRIVE_LETTER_PATTERN = /^[a-zA-Z]:[\\/]/u;

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return ARTIFACT_KINDS.some((kind) => kind === value);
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

function resolveInsideRoot(root: string, ref: string): string | null {
  const rootSegments = normalizeAbsolutePath(root)
    .split('/')
    .filter((segment) => segment.length > 0);
  const segments = [...rootSegments];
  for (const segment of ref.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (segments.length <= rootSegments.length) {
        return null;
      }
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join('/')}`;
}

function formatArtifactKinds(): string {
  return `${ARTIFACT_KINDS.slice(0, -1).join(', ')}, or ${ARTIFACT_KINDS[ARTIFACT_KINDS.length - 1] ?? ''}`;
}

function buildRef(
  kind: ArtifactKind,
  ref: string,
  workingDirectory: string,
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
        'Image and file artifacts need a filesystem path (absolute or relative to the Working Directory).',
    };
  }
  if (DRIVE_LETTER_PATTERN.test(ref)) {
    return {
      ok: false,
      error: 'Image and file artifacts need a POSIX filesystem path, not a drive-letter path.',
    };
  }
  if (URL_SCHEME_PATTERN.test(ref)) {
    return { ok: false, error: 'Image and file artifacts need a filesystem path, not a URL.' };
  }
  if (ref.startsWith('/')) {
    return { ok: true, ref: normalizeAbsolutePath(ref) };
  }
  const root = workingDirectory.trim();
  if (root.length === 0 || !root.startsWith('/')) {
    return {
      ok: false,
      error:
        'Image and file artifacts need a filesystem path (absolute or relative to the Working Directory).',
    };
  }
  const resolved = resolveInsideRoot(root, ref);
  if (resolved === null) {
    return {
      ok: false,
      error:
        'Relative image and file artifacts must stay inside the Working Directory; use an absolute path otherwise.',
    };
  }
  return { ok: true, ref: resolved };
}

interface ArtifactFields {
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly ref: string;
  readonly description?: string;
}

type ArtifactFieldsResult =
  | { readonly ok: true; readonly fields: ArtifactFields }
  | { readonly ok: false; readonly error: string };

function readArtifactFields(raw: unknown): ArtifactFieldsResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Artifact details must be an object.' };
  }
  const kind = raw['kind'];
  if (!isArtifactKind(kind)) {
    return {
      ok: false,
      error: `Unsupported artifact kind "${String(kind)}"; expected ${formatArtifactKinds()}.`,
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
  return {
    ok: true,
    fields: {
      kind,
      title,
      ref: rawRef,
      ...(rawDescription !== undefined ? { description: rawDescription } : {}),
    },
  };
}

export function buildArtifact(raw: unknown, workingDirectory: string): BuildArtifactResult {
  const parsed = readArtifactFields(raw);
  if (!parsed.ok) {
    return parsed;
  }
  const { kind, title } = parsed.fields;
  const ref = buildRef(kind, parsed.fields.ref.trim(), workingDirectory);
  if (!ref.ok) {
    return ref;
  }
  const description = parsed.fields.description?.trim() ?? '';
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
  const parsed = readArtifactFields(value);
  if (!parsed.ok) {
    return null;
  }
  const { kind, title, ref, description } = parsed.fields;
  if (!isArtifactRef(kind, ref)) {
    return null;
  }
  if (description === '') {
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

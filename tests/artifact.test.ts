import { describe, expect, it } from 'vitest';

import {
  buildArtifact,
  isArtifactKind,
  parseArtifact,
  upsertArtifact,
} from '../src/shared/artifact';
import type { Artifact } from '../src/shared/artifact';

const WORKING_DIRECTORY = '/home/sandbox/workspace/alpha';

describe('isArtifactKind', () => {
  it('accepts only the fixed artifact kinds', () => {
    expect(isArtifactKind('link')).toBe(true);
    expect(isArtifactKind('image')).toBe(true);
    expect(isArtifactKind('file')).toBe(true);
    expect(isArtifactKind('video')).toBe(false);
    expect(isArtifactKind('')).toBe(false);
    expect(isArtifactKind(null)).toBe(false);
  });
});

describe('buildArtifact', () => {
  it('builds a link artifact with a normalised http(s) URL', () => {
    expect(
      buildArtifact(
        {
          kind: 'link',
          title: '  Checkout flow prototype  ',
          ref: '  http://localhost:5173/checkout  ',
          description: '  Local prototype  ',
        },
        WORKING_DIRECTORY,
      ),
    ).toEqual({
      ok: true,
      artifact: {
        kind: 'link',
        title: 'Checkout flow prototype',
        ref: 'http://localhost:5173/checkout',
        description: 'Local prototype',
      },
    });
  });

  it('resolves a relative image ref against the Working Directory', () => {
    expect(
      buildArtifact(
        { kind: 'image', title: 'Hero screenshot', ref: '.worktrees/checkout/hero-shot.png' },
        WORKING_DIRECTORY,
      ),
    ).toEqual({
      ok: true,
      artifact: {
        kind: 'image',
        title: 'Hero screenshot',
        ref: '/home/sandbox/workspace/alpha/.worktrees/checkout/hero-shot.png',
      },
    });
  });

  it('resolves a relative file ref and keeps an absolute path', () => {
    expect(
      buildArtifact(
        { kind: 'file', title: 'Report', ref: 'reports/./2026//summary.csv' },
        WORKING_DIRECTORY,
      ),
    ).toEqual({
      ok: true,
      artifact: {
        kind: 'file',
        title: 'Report',
        ref: '/home/sandbox/workspace/alpha/reports/2026/summary.csv',
      },
    });
    expect(
      buildArtifact(
        { kind: 'file', title: 'Report', ref: '/tmp/out/../out/summary.csv' },
        WORKING_DIRECTORY,
      ),
    ).toEqual({
      ok: true,
      artifact: {
        kind: 'file',
        title: 'Report',
        ref: '/tmp/out/summary.csv',
      },
    });
  });

  it('keeps relative references inside the Working Directory and rejects escapes', () => {
    expect(
      buildArtifact(
        { kind: 'file', title: 'Report', ref: 'reports/../summary.csv' },
        WORKING_DIRECTORY,
      ),
    ).toEqual({
      ok: true,
      artifact: {
        kind: 'file',
        title: 'Report',
        ref: '/home/sandbox/workspace/alpha/summary.csv',
      },
    });
    for (const ref of ['../../etc/passwd', '../alpha2/secret.txt', 'reports/../../outside.csv']) {
      expect(buildArtifact({ kind: 'file', title: 'Report', ref }, WORKING_DIRECTORY)).toEqual({
        ok: false,
        error:
          'Relative image and file artifacts must stay inside the Working Directory; use an absolute path otherwise.',
      });
    }
  });

  it('rejects URL-like and drive-letter paths for images and files', () => {
    for (const ref of ['file:/x', 'file:///x', 'https:/example.dev/x']) {
      expect(buildArtifact({ kind: 'file', title: 'Report', ref }, WORKING_DIRECTORY)).toEqual({
        ok: false,
        error: 'Image and file artifacts need a filesystem path, not a URL.',
      });
    }
    for (const ref of ['C:/x', 'c:\\x']) {
      expect(buildArtifact({ kind: 'image', title: 'Shot', ref }, WORKING_DIRECTORY)).toEqual({
        ok: false,
        error: 'Image and file artifacts need a POSIX filesystem path, not a drive-letter path.',
      });
    }
  });

  it('omits a blank description', () => {
    expect(
      buildArtifact({ kind: 'link', title: 'Docs', ref: 'https://example.dev' }, WORKING_DIRECTORY),
    ).toEqual({
      ok: true,
      artifact: { kind: 'link', title: 'Docs', ref: 'https://example.dev/' },
    });
  });

  it('rejects unsupported kinds with a clear error', () => {
    expect(
      buildArtifact({ kind: 'video', title: 'Clip', ref: 'clip.mp4' }, WORKING_DIRECTORY),
    ).toEqual({
      ok: false,
      error: 'Unsupported artifact kind "video"; expected link, image, or file.',
    });
  });

  it('rejects links that are not http(s) URLs', () => {
    for (const ref of [
      '/tmp/prototype.html',
      'ftp://example.dev/file',
      'file:///tmp/x',
      'localhost:5173',
    ]) {
      expect(buildArtifact({ kind: 'link', title: 'Broken', ref }, WORKING_DIRECTORY)).toEqual({
        ok: false,
        error: 'Link artifacts need an http(s) URL.',
      });
    }
  });

  it('rejects image and file refs that are empty or URL-like', () => {
    for (const kind of ['image', 'file'] as const) {
      expect(buildArtifact({ kind, title: 'Broken', ref: '   ' }, WORKING_DIRECTORY)).toEqual({
        ok: false,
        error: 'Artifact ref must be a non-empty string.',
      });
      expect(
        buildArtifact(
          { kind, title: 'Broken', ref: 'https://example.dev/out.png' },
          WORKING_DIRECTORY,
        ),
      ).toEqual({
        ok: false,
        error: 'Image and file artifacts need a filesystem path, not a URL.',
      });
    }
  });

  it('rejects missing titles, missing refs and malformed fields', () => {
    expect(
      buildArtifact({ kind: 'link', title: '  ', ref: 'https://x.dev' }, WORKING_DIRECTORY),
    ).toEqual({ ok: false, error: 'Artifact title must be a non-empty string.' });
    expect(buildArtifact({ kind: 'link', title: 'X', ref: 42 }, WORKING_DIRECTORY)).toEqual({
      ok: false,
      error: 'Artifact ref must be a non-empty string.',
    });
    expect(
      buildArtifact(
        { kind: 'link', title: 'X', ref: 'https://x.dev', description: 7 },
        WORKING_DIRECTORY,
      ),
    ).toEqual({ ok: false, error: 'Artifact description must be a string when provided.' });
    expect(buildArtifact(null, WORKING_DIRECTORY)).toEqual({
      ok: false,
      error: 'Artifact details must be an object.',
    });
  });
});

describe('parseArtifact', () => {
  it('accepts a valid link and an absolute-path image or file', () => {
    expect(
      parseArtifact({
        kind: 'link',
        title: 'Preview',
        ref: 'https://preview.example.dev/pr-42',
        description: 'Deploy preview',
      }),
    ).toEqual({
      kind: 'link',
      title: 'Preview',
      ref: 'https://preview.example.dev/pr-42',
      description: 'Deploy preview',
    });
    expect(parseArtifact({ kind: 'image', title: 'Hero', ref: '/work/alpha/hero.png' })).toEqual({
      kind: 'image',
      title: 'Hero',
      ref: '/work/alpha/hero.png',
    });
    expect(parseArtifact({ kind: 'file', title: 'Report', ref: '/work/alpha/report.csv' })).toEqual(
      { kind: 'file', title: 'Report', ref: '/work/alpha/report.csv' },
    );
  });

  it('rejects unknown kinds, malformed refs and incomplete payloads', () => {
    for (const value of [
      null,
      undefined,
      'artifact',
      [],
      {},
      { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' },
      { kind: 'link', title: 'Preview', ref: '/work/preview.html' },
      { kind: 'file', title: 'Report', ref: 'reports/report.csv' },
      { kind: 'image', title: 'Hero', ref: 'https://example.dev/hero.png' },
      { kind: 'file', title: '', ref: '/work/report.csv' },
      { kind: 'file', title: 'Report', ref: '' },
      { kind: 'file', title: 'Report', ref: '/work/report.csv', description: '' },
      { kind: 'file', title: 'Report', ref: '/work/report.csv', description: 7 },
    ]) {
      expect(parseArtifact(value)).toBeNull();
    }
  });
});

describe('upsertArtifact', () => {
  const link: Artifact = { kind: 'link', title: 'Prototype', ref: 'http://localhost:5173' };
  const image: Artifact = {
    kind: 'image',
    title: 'Hero',
    ref: '/work/alpha/hero.png',
  };
  const file: Artifact = { kind: 'file', title: 'Report', ref: '/work/alpha/report.csv' };

  it('adds new artifacts newest-first', () => {
    expect(upsertArtifact([], link)).toEqual([link]);
    expect(upsertArtifact([link], image)).toEqual([image, link]);
    expect(upsertArtifact([image, link], file)).toEqual([file, image, link]);
  });

  it('updates an existing ref in place and moves it to the newest position', () => {
    const updated: Artifact = {
      kind: 'link',
      title: 'Prototype v2',
      ref: 'http://localhost:5173',
      description: 'Updated preview',
    };

    expect(upsertArtifact([file, image, link], updated)).toEqual([updated, file, image]);
  });

  it('does not mutate the input list', () => {
    const current = [link];
    const next = upsertArtifact(current, image);

    expect(current).toEqual([link]);
    expect(next).not.toBe(current);
  });
});
